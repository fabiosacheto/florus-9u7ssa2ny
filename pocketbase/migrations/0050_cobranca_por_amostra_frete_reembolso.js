// 0050_cobranca_por_amostra_frete_reembolso.js
// T-F4-003 — CORREÇÃO DE MODELO (champion, 27/11/2026). Dois erro meus, ditos por ele:
//
// 1) "Quando o cliente solicita 'Amostra' o valor de R$ 300,00 inclui vários produtos."
//    → O VALOR É POR AMOSTRA (o envio/kit), NÃO POR PRODUTO.
//      No caso da Maria: 3 produtos = UMA amostra = R$ 300,00. Não são R$ 900.
//      Eu havia criado uma cobrança POR PRODUTO (índice único em `aceite_id`) — errado.
//      Passa a ser uma cobrança por AMOSTRA/RODADA: índice único em (proposta_id, rodada).
//
// 2) "a decisão de não cobrar pela 'Amostra' não depende da aprovação dos produtos enviados"
//    → A COBRANÇA NÃO DEPENDE DE APROVAÇÃO. O cliente pode aprovar 1, 2 ou nenhum produto.
//      A isenção é só por: cliente, visita à fábrica, ou decisão estratégica do gestor.
//
// 3) "Para cliente fora do Brasil é cobrado, à parte, o frete, calculado pelo endereço do
//    cliente e pela empresa de remessa internacional."
//    → FRETE É SEPARADO DO VALOR DA AMOSTRA, só para destinatário FORA do Brasil.
//      O sistema NÃO calcula frete: registra o valor informado por quem despacha. Número de
//      dinheiro não se inventa.
//
// 4) "o valor de R$ 300,00 cobrados pela 'Amostra' é reembolsado no momento da produção e em
//    formato de desconto no valor total do projeto."
//    → REEMBOLSO = DESCONTO NO PROJETO, na produção. Marca-se aqui que a amostra paga ficou
//      reembolsável quando o cliente aprovou os produtos; a EFETIVAÇÃO do abatimento é a
//      T-F4-004 (pagamento e conciliação), que não é desta task.
//
// NADA é apagado: as cobranças já gravadas por produto ficam, e as linhas duplicadas da mesma
// rodada são preservadas com uma marca — a limpeza é decisão do champion, não minha.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('cobrancas')

    // ---- campos novos ----
    if (!col.fields.getByName('rodada')) {
      col.fields.add(new NumberField({ name: 'rodada', onlyInt: true, min: 1 }))
    }
    if (!col.fields.getByName('internacional')) {
      col.fields.add(new BoolField({ name: 'internacional' }))
    }
    if (!col.fields.getByName('destino_pais')) {
      col.fields.add(new TextField({ name: 'destino_pais', max: 60 }))
    }
    if (!col.fields.getByName('frete_valor')) {
      col.fields.add(new NumberField({ name: 'frete_valor' }))
    }
    if (!col.fields.getByName('frete_moeda')) {
      col.fields.add(new TextField({ name: 'frete_moeda', max: 10 }))
    }
    if (!col.fields.getByName('frete_transportadora')) {
      col.fields.add(new TextField({ name: 'frete_transportadora', max: 120 }))
    }
    if (!col.fields.getByName('frete_informado_por')) {
      col.fields.add(new TextField({ name: 'frete_informado_por', max: 120 }))
    }
    if (!col.fields.getByName('reembolso_previsto')) {
      col.fields.add(new BoolField({ name: 'reembolso_previsto' }))
    }
    if (!col.fields.getByName('reembolso_forma')) {
      col.fields.add(
        new SelectField({
          name: 'reembolso_forma',
          maxSelect: 1,
          values: ['desconto_no_projeto', 'nao_se_aplica'],
        }),
      )
    }
    if (!col.fields.getByName('reembolso_em')) {
      col.fields.add(new DateField({ name: 'reembolso_em' }))
    }
    if (!col.fields.getByName('reembolso_registrado_por')) {
      col.fields.add(new TextField({ name: 'reembolso_registrado_por', max: 120 }))
    }

    // ---- índices: uma cobrança por AMOSTRA (proposta + rodada), não por produto ----
    try {
      col.removeIndex('idx_cobranca_por_aceite')
    } catch (_) {}
    try {
      col.addIndex('idx_cobranca_por_amostra', true, 'proposta_id, rodada', '')
    } catch (_) {}
    app.save(col)

    // ---- as linhas antigas ganham a rodada do aceite a que se referem ----
    let antigas = []
    try {
      antigas = app.findRecordsByFilter('cobrancas', "cobranca_id != ''", 'created', 2000, 0)
    } catch (_) {
      antigas = []
    }
    let ajustadas = 0
    for (const c of antigas) {
      if (c.getInt('rodada') > 0) continue
      let rodada = 1
      const aceiteId = c.getString('aceite_id')
      if (aceiteId) {
        try {
          const a = app.findFirstRecordByData('amostras_aceite', 'aceite_id', aceiteId)
          rodada = a.getInt('rodada') || 1
        } catch (_) {
          rodada = 1
        }
      }
      c.set('rodada', rodada)
      c.set('reembolso_forma', 'nao_se_aplica')
      try {
        app.save(c)
        ajustadas++
      } catch (err) {
        // linha duplicada da mesma rodada: fica como está e é declarada, não se apaga dinheiro
        console.log(
          '0050: linha ' + c.getString('cobranca_id') + ' mantida como está: ' + String(err),
        )
      }
    }
    console.log('0050: ' + ajustadas + ' cobrança(s) antigas ganharam rodada sem apagar nada')
  },
  (app) => {
    const col = app.findCollectionByNameOrId('cobrancas')
    try {
      col.removeIndex('idx_cobranca_por_amostra')
    } catch (_) {}
    try {
      col.addIndex('idx_cobranca_por_aceite', true, 'aceite_id', '')
    } catch (_) {}
    for (const campo of [
      'rodada',
      'internacional',
      'destino_pais',
      'frete_valor',
      'frete_moeda',
      'frete_transportadora',
      'frete_informado_por',
      'reembolso_previsto',
      'reembolso_forma',
      'reembolso_em',
      'reembolso_registrado_por',
    ]) {
      try {
        col.fields.removeByName(campo)
      } catch (_) {}
    }
    app.save(col)
  },
)
