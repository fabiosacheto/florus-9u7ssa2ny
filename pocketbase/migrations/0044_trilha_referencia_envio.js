// 0044_trilha_referencia_envio.js
// T-F3-008 — a trilha do pedido precisa mostrar o envio (achado do ensaio, 25/11/2026).
//
// O DEFEITO, encontrado no ensaio do champion:
//   Os eventos de envio (`registrar_envio`, `confirmar_recebimento`, `marcar_duplicado`) eram
//   gravados na auditoria SEM `pedido_id_ref`. A tela Trilha filtra por esse campo; logo, o
//   envio da proposta 2026-0077 à Maria existia, estava auditado, e NÃO aparecia na história
//   do pedido 20260929-0003. A trilha prometia a história do pedido e entregava a história
//   pela metade.
//
// O CONSERTO TEM DUAS PARTES:
//   1. `registro_envios.js` passa a gravar `pedido_id_ref` (feito na mesma versão desta
//      migration);
//   2. esta migration preenche a referência nos eventos JÁ gravados — autorização do champion
//      em 25/11/2026 ("Corrija também os de hoje").
//
// O QUE ESTA MIGRATION **NÃO** FAZ — e não pode fazer:
//   Só escreve `pedido_id_ref`. Autor, hora, ação, antes/depois, motivo e resultado são os
//   FATOS do evento e permanecem intocados. Corrigir a referência é completar o índice;
//   reescrever o fato seria falsificar a trilha, que é justamente o que ela existe para impedir.
//
// COMO O EVENTO É LIGADO AO ENVIO (sem inventar):
//   `envios` guarda `envio_id`, `pedido_id`, `documento_id`, `created` e `updated`. O evento de
//   auditoria não guarda o id do envio; a ligação é feita por evidência objetiva:
//     • `registrar_envio`     → o motivo nomeia o documento (ex.: "… · 2026-0077") E o evento
//                               nasceu no instante do `created` do envio;
//     • `confirmar_recebimento`→ o evento nasceu no instante do `confirmado_em`/`updated`;
//     • `marcar_duplicado`    → o evento nasceu no instante do `updated`.
//   Exijo UM único candidato dentro da tolerância. Ambíguo (dois ou nenhum) NÃO é preenchido:
//   fica como está e é registrado no log — palpite em trilha é pior que lacuna visível.

const TOLERANCIA_MS = 15000

migrate(
  (app) => {
    const ACOES_ENVIO = ['registrar_envio', 'confirmar_recebimento', 'marcar_duplicado']

    let envios = []
    try {
      envios = app.findRecordsByFilter('envios', "id != ''", 'created', 5000, 0)
    } catch (err) {
      console.error('0044: falha ao ler envios', err)
      envios = []
    }

    // Índice dos envios por instante, para achar candidato sem varrer a tabela por evento.
    const porInstante = []
    for (const e of envios) {
      const pedido = e.getString('pedido_id') || ''
      if (!pedido) continue
      const marcas = []
      const c = new Date(e.getString('created')).getTime()
      if (!isNaN(c)) marcas.push(c)
      const u = new Date(e.getString('updated')).getTime()
      if (!isNaN(u)) marcas.push(u)
      const conf = new Date(e.getString('confirmado_em')).getTime()
      if (!isNaN(conf)) marcas.push(conf)
      porInstante.push({
        pedido: pedido,
        documento: e.getString('documento_id') || '',
        marcas: marcas,
      })
    }

    let eventos = []
    try {
      eventos = app.findRecordsByFilter('auditoria', "pedido_id_ref = ''", '-created', 5000, 0)
    } catch (err) {
      console.error('0044: falha ao ler auditoria', err)
      eventos = []
    }

    let preenchidos = 0
    let ambiguos = 0
    let semCandidato = 0

    for (const ev of eventos) {
      const acao = ev.getString('acao') || ''
      if (ACOES_ENVIO.indexOf(acao) < 0) continue

      const quando = new Date(ev.getString('created')).getTime()
      if (isNaN(quando)) continue
      const motivo = ev.getString('motivo') || ''

      const candidatos = []
      for (const cand of porInstante) {
        // `registrar_envio` só casa se o motivo nomear o documento do envio: é o que impede
        // ligar ao pedido errado quando dois envios acontecem no mesmo intervalo.
        if (acao === 'registrar_envio' && cand.documento && motivo.indexOf(cand.documento) < 0)
          continue
        let perto = false
        for (const m of cand.marcas) {
          if (Math.abs(m - quando) <= TOLERANCIA_MS) {
            perto = true
            break
          }
        }
        if (perto) candidatos.push(cand)
      }

      if (candidatos.length === 1) {
        ev.set('pedido_id_ref', candidatos[0].pedido)
        app.save(ev)
        preenchidos++
      } else if (candidatos.length > 1) {
        ambiguos++
      } else {
        semCandidato++
      }
    }

    console.log(
      '0044: eventos preenchidos = ' +
        preenchidos +
        ', ambíguos (não tocados) = ' +
        ambiguos +
        ', sem candidato = ' +
        semCandidato,
    )
  },
  (app) => {
    // Reverte apenas a referência que esta migration escreveu? Não é possível distinguir os
    // preenchidos aqui dos que o hook agora grava corretamente. A reversão desfaz os eventos
    // que ficaram sem referência e cujo pedido é o de um envio — o mesmo critério, ao contrário.
    const ACOES_ENVIO = ['registrar_envio', 'confirmar_recebimento', 'marcar_duplicado']
    let eventos = []
    try {
      eventos = app.findRecordsByFilter('auditoria', "pedido_id_ref != ''", '-created', 5000, 0)
    } catch (err) {
      eventos = []
    }
    for (const ev of eventos) {
      if (ACOES_ENVIO.indexOf(ev.getString('acao')) < 0) continue
      ev.set('pedido_id_ref', '')
      app.save(ev)
    }
  },
)
