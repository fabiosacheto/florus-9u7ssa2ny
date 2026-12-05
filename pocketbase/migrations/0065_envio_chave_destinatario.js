// 0065_envio_chave_destinatario.js
// T-F4-007 — CHAVE ESTÁVEL DE DESTINATÁRIO (pendência P3 da Fase 3).
//
// O DEFEITO, no dado real: ENV-2026-0011 "Maria Erotides" e ENV-2026-0012
// "Maria — Gerente de Compras (+55 11 99311-7171)" são a MESMA pessoa, mesmo documento e mesma
// versão — dois registros. A idempotência comparava o destinatário como TEXTO DIGITADO:
// "idempotência por texto à mão não é idempotência".
//
// A ESCOLHA DO CHAMPION (05/12/2026): **A — vincular o envio ao contato do pedido, com
// telefone/e-mail como rede**. O vendedor deixa de digitar o nome: escolhe o contato que já
// está no pedido. Sem contato no pedido, a chave cai no telefone/e-mail normalizado; sem os
// dois, no texto normalizado.
//
// O QUE ESTA MIGRATION FAZ:
//   1. cria `destinatario_chave` (a identidade usada na comparação) e `destinatario_origem`
//      (de onde a chave veio: contato do pedido, telefone, e-mail ou texto);
//   2. TROCA o índice único: sai `(documento_id, documento_versao, destinatario)` — que é
//      exatamente o que deixava o texto diferente passar — e entra
//      `(documento_id, documento_versao, destinatario_chave)` com `destinatario_chave != ''`;
//   3. preenche a chave dos envios que já existem, a partir do contato do pedido de cada um.
//      O TEXTO do destinatário não é reescrito: o fato do envio é imutável (T-F3-006).
//      O que está marcado como [DUPLICADO] fica com a chave VAZIA de propósito — ele não
//      disputa a vaga de um envio novo da mesma pessoa.
//
// Nada é apagado.

migrate(
  (app) => {
    const envios = app.findCollectionByNameOrId('envios')

    // 1. campos novos
    if (!envios.fields.getByName('destinatario_chave')) {
      envios.fields.add(
        new TextField({
          name: 'destinatario_chave',
          max: 200,
          required: false,
        }),
      )
    }
    if (!envios.fields.getByName('destinatario_origem')) {
      envios.fields.add(
        new SelectField({
          name: 'destinatario_origem',
          maxSelect: 1,
          required: false,
          values: ['contato_pedido', 'telefone', 'email', 'texto'],
        }),
      )
    }

    // 2. o índice antigo sai; entra o da chave
    const restantes = []
    for (const sql of envios.indexes) {
      if (sql.indexOf('idx_envios_idempotencia') >= 0) continue
      restantes.push(sql)
    }
    restantes.push(
      "CREATE UNIQUE INDEX idx_envios_idempotencia ON envios (documento_id, documento_versao, destinatario_chave) WHERE destinatario_chave != ''",
    )
    envios.indexes = restantes
    app.save(envios)

    // 3. preenche a chave dos envios existentes, sem tocar no texto do destinatário
    function soDigitos(s) {
      return String(s || '').replace(/[^0-9]/g, '')
    }
    function texto(s) {
      return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
    }

    let preenchidos = 0
    let pulados = 0
    const todos = []
    try {
      const lote = app.findRecordsByFilter('envios', "id != ''", '-created', 500, 0)
      for (const e of lote) todos.push(e)
    } catch (err) {
      console.error('0065: falha ao ler envios', err)
    }

    for (const e of todos) {
      if (String(e.getString('observacoes') || '').indexOf('[DUPLICADO') === 0) {
        pulados++
        continue
      }
      const pedidoId = e.getString('pedido_id')
      let chave = ''
      let origem = 'texto'
      if (pedidoId) {
        let pedido = null
        try {
          pedido = app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
        } catch (err) {
          pedido = null
        }
        if (pedido) {
          const nomeContato = texto(pedido.getString('contato_nome') || pedido.getString('contato'))
          const celular = soDigitos(pedido.getString('contato_celular'))
          const email = String(pedido.getString('contato_email') || '')
            .toLowerCase()
            .trim()
          if (nomeContato) {
            chave = pedidoId + '|' + nomeContato
            origem = 'contato_pedido'
          } else if (celular) {
            chave = pedidoId + '|tel:' + celular
            origem = 'telefone'
          } else if (email) {
            chave = pedidoId + '|mail:' + email
            origem = 'email'
          }
        }
      }
      if (!chave) {
        chave = 'txt:' + texto(e.getString('destinatario'))
        origem = 'texto'
      }
      e.set('destinatario_chave', chave)
      e.set('destinatario_origem', origem)
      try {
        app.save(e)
        preenchidos++
      } catch (err) {
        // duas linhas com a mesma chave (histórico já duplicado): mantém a primeira e declara
        console.error('0065: não foi possível gravar a chave de ' + e.getString('envio_id'), err)
        pulados++
      }
    }
    console.log(
      '0065: chave de destinatário criada — ' +
        preenchidos +
        ' preenchidos, ' +
        pulados +
        ' preservados sem chave',
    )
  },
  (app) => {
    const envios = app.findCollectionByNameOrId('envios')
    const restantes = []
    for (const sql of envios.indexes) {
      if (sql.indexOf('idx_envios_idempotencia') >= 0) continue
      restantes.push(sql)
    }
    restantes.push(
      'CREATE UNIQUE INDEX idx_envios_idempotencia ON envios (documento_id, documento_versao, destinatario)',
    )
    envios.indexes = restantes
    app.save(envios)
  },
)
