// 0047_auditoria_followup_ref.js
// T-F4-002 — correção do Histórico da oportunidade (defeito achado pelo champion em 26/11).
//
// DOIS PROBLEMAS REAIS:
//   1. O evento de transição guardava o PEDIDO (`pedido_id_ref`), não a OPORTUNIDADE. Um pedido
//      pode ter mais de uma oportunidade (o ensaio da Fase 3 tem duas) — filtrar só pelo pedido
//      misturaria históricos de oportunidades diferentes, que é pior que não mostrar nada.
//      Esta migration cria `followup_id_ref` e preenche o que já existe.
//   2. A coleção `auditoria` só é legível por gestor/admin. O vendedor dono da oportunidade não
//      conseguia ver o histórico do próprio trabalho. A leitura passa a ter uma rota própria
//      (`/followup-historico`), que confere a posse — a RLS da Trilha continua fechada, que é
//      o que mantém a Trilha íntegra.
//
// PREENCHIMENTO DO PASSADO, COM CRITÉRIO (lição da T-F3-008: palpite em trilha é pior que
// lacuna visível): só preencho onde o pedido tem EXATAMENTE UMA oportunidade — aí não há
// dúvida sobre de quem é o evento. Onde há mais de uma, deixo em branco e isso é dito no
// relatório. Nada é reescrito: só se acrescenta a referência que faltava.

migrate(
  (app) => {
    const auditoria = app.findCollectionByNameOrId('auditoria')
    if (!auditoria.fields.getByName('followup_id_ref')) {
      auditoria.fields.add(new TextField({ name: 'followup_id_ref', max: 30 }))
      app.save(auditoria)
    }

    const acoesFollowup = [
      'criar_followup',
      'criar_followup_manual',
      'adiar_followup',
      'encerrar_followup',
      'reabrir_followup',
      'concluir_followup',
    ]

    // eventos de follow-up ainda sem a referência da oportunidade
    let eventos = []
    try {
      eventos = app.findRecordsByFilter(
        'auditoria',
        "followup_id_ref = '' && (acao = 'criar_followup' || acao = 'criar_followup_manual' || acao = 'adiar_followup' || acao = 'encerrar_followup' || acao = 'reabrir_followup' || acao = 'concluir_followup')",
        'created',
        1000,
        0,
      )
    } catch (_) {
      eventos = []
    }

    // agrupa por pedido e só resolve quando existe UMA única oportunidade naquele pedido
    const porPedido = {}
    for (const ev of eventos) {
      const pid = ev.getString('pedido_id_ref')
      if (!pid) continue
      if (!porPedido[pid]) porPedido[pid] = []
      porPedido[pid].push(ev)
    }

    for (const pid of Object.keys(porPedido)) {
      let fups = []
      try {
        fups = app.findRecordsByFilter('followups', 'pedido_id = {:p}', 'created', 50, 0, {
          p: pid,
        })
      } catch (_) {
        fups = []
      }
      if (fups.length !== 1) {
        console.log(
          '0047: pedido ' +
            pid +
            ' tem ' +
            fups.length +
            ' oportunidades — referência deixada em branco',
        )
        continue
      }
      const alvo = fups[0].id
      for (const ev of porPedido[pid]) {
        ev.set('followup_id_ref', alvo)
        app.save(ev)
      }
      console.log(
        '0047: ' + porPedido[pid].length + ' evento(s) do pedido ' + pid + ' ligados a ' + alvo,
      )
    }
  },
  (app) => {
    const auditoria = app.findCollectionByNameOrId('auditoria')
    try {
      auditoria.fields.removeByName('followup_id_ref')
      app.save(auditoria)
    } catch (_) {}
  },
)
