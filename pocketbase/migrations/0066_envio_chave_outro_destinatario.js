// 0066_envio_chave_outro_destinatario.js
// T-F4-007 — COMPLETA A CHAVE DOS ENVIOS QUE FICARAM SEM ELA.
//
// O QUE ACONTECEU NA 0065: ela preencheu a chave de todos os envios pelo contato do pedido, sem
// olhar QUEM tinha recebido. Quando um mesmo pedido tinha vários envios para pessoas diferentes,
// todos caíam na MESMA chave e o índice único aceitava o primeiro e recusava os outros — que
// ficaram sem chave (é o caso dos 5 envios de ensaio do pedido 20261124-9001, hoje arquivado).
//
// A REGRA COMPLETA (a mesma do hook `registro_envios.js`):
//   1. quem recebeu casa com o contato do pedido por NOME, TELEFONE (9 últimos dígitos) ou
//      E-MAIL  → pedido_id|nome-do-contato        (o caminho normal)
//   2. não casa                               → pedido_id|outro:texto   (exceção declarada)
//   3. pedido sem contato nenhum              → txt:texto               (último recurso)
//
// Esta migration só age nos registros que estão SEM chave. Nada é reescrito além disso e o
// texto do destinatário continua intacto.

migrate(
  (app) => {
    function semAcento(s) {
      return String(s || '')
        .toLowerCase()
        .replace(/[àáâãä]/g, 'a')
        .replace(/[èéêë]/g, 'e')
        .replace(/[ìíîï]/g, 'i')
        .replace(/[òóôõö]/g, 'o')
        .replace(/[ùúûü]/g, 'u')
        .replace(/ç/g, 'c')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
    }
    function soDigitos(s) {
      return String(s || '').replace(/[^0-9]/g, '')
    }

    let preenchidos = 0
    let restantes = 0
    const todos = []
    try {
      const lote = app.findRecordsByFilter('envios', "id != ''", '-created', 500, 0)
      for (const e of lote) todos.push(e)
    } catch (err) {
      console.error('0066: falha ao ler envios', err)
    }

    for (const e of todos) {
      if (e.getString('destinatario_chave')) continue
      // Marcado como duplicado fica de fora de propósito: não disputa a vaga (RN-4.017).
      if (String(e.getString('observacoes') || '').indexOf('[DUPLICADO') === 0) continue

      const digitado = semAcento(e.getString('destinatario'))
      const digitadoDigitos = soDigitos(e.getString('destinatario'))
      const digitadoEmail = String(e.getString('destinatario') || '')
        .toLowerCase()
        .trim()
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
          const nomeContato = semAcento(
            pedido.getString('contato_nome') || pedido.getString('contato'),
          )
          const celular = soDigitos(pedido.getString('contato_celular'))
          const email = String(pedido.getString('contato_email') || '')
            .toLowerCase()
            .trim()
          const casouNome =
            nomeContato &&
            (digitado === nomeContato ||
              digitado.indexOf(nomeContato + ' ') === 0 ||
              digitado.indexOf(' ' + nomeContato) > 0)
          const casouTelefone =
            celular && digitadoDigitos && celular.slice(-9) === digitadoDigitos.slice(-9)
          const casouEmail = email && digitadoEmail === email
          if (nomeContato && (casouNome || casouTelefone || casouEmail)) {
            chave = pedidoId + '|' + nomeContato
            origem = 'contato_pedido'
          } else if (casouTelefone) {
            chave = pedidoId + '|tel:' + celular
            origem = 'telefone'
          } else if (casouEmail) {
            chave = pedidoId + '|mail:' + email
            origem = 'email'
          } else if (digitado) {
            chave = pedidoId + '|outro:' + digitado
            origem = 'texto'
          }
        }
      }
      if (!chave) {
        chave = 'txt:' + digitado
        origem = 'texto'
      }

      e.set('destinatario_chave', chave)
      e.set('destinatario_origem', origem)
      try {
        app.save(e)
        preenchidos++
      } catch (err) {
        restantes++
        console.error('0066: não foi possível gravar a chave de ' + e.getString('envio_id'), err)
      }
    }
    console.log(
      '0066: chave completada — ' + preenchidos + ' preenchidos, ' + restantes + ' restantes',
    )
  },
  () => {
    // Reversão não mexe nos dados: a 0065 já recria o índice antigo, e apagar a chave de novos
    // registros destruiria identidade sem ganho nenhum.
  },
)
