// 0046_followup_transicoes.js
// T-F4-002 (SPEC-4-001, onda 2) — LEMBRETE na tela, ADIAR, ENCERRAR e REABRIR com motivo,
// e CONCLUIR a próxima ação. Tudo auditado; nada é apagado.
//
// INSUMOS DECIDIDOS PELO CHAMPION (26/11/2026):
//   • Lembrete SÓ NA TELA do sistema. Ele recusou e-mail e WhatsApp — fato que embasou a
//     escolha: no ambiente de teste nenhum e-mail é enviado e o relay tem limite baixo por
//     hora; e o WhatsApp oficial custaria por mensagem. Nada aqui envia nada.
//   • ADIAR e REABRIR: vendedor dono + gestor/admin.
//   • Regra da fase (escopo): o follow-up NÃO envia mensagem, não negocia, não desqualifica
//     e não fecha sozinho — ele organiza; o vendedor age e registra.
//
// DESENHO:
//   • `estado`: aberta → concluida (ação feita) | encerrada (não vai acontecer) → aberta
//     (reabertura).
//   • Cada transição GRAVA quem, quando, por quê: `motivo_ultima_transicao`,
//     `ultima_transicao_em`, `ultima_transicao_por`, e o EVENTO na Trilha.
//   • O histórico completo (quantas vezes adiou, quanto tempo ficou parada) vem da TRILHA —
//     nada é reescrito no registro; reabrir preserva tudo.
//   • Adiar: `prazo_em` muda e `adiamentos` conta as vezes. O SLA original (`sla_dias`) NÃO é
//     reescrito — o que mudou foi a data combinada, com motivo.
//
// ESTA MIGRATION ABRE A EDIÇÃO (`updateRule`), que na onda 1 estava fechada por fail-closed.
// A regra de quem pode o quê não fica na RLS: fica no hook `followup_transicoes.js`, que é
// onde a alçada e o motivo são exigidos — RLS nega antes do hook e devolveria 404 sem motivo.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('followups')

    // ---- campos novos: a memória da última transição (o histórico inteiro fica na Trilha) ----
    if (!col.fields.getByName('motivo_ultima_transicao')) {
      col.fields.add(new TextField({ name: 'motivo_ultima_transicao', max: 500 }))
    }
    if (!col.fields.getByName('ultima_transicao_em')) {
      col.fields.add(new DateField({ name: 'ultima_transicao_em' }))
    }
    if (!col.fields.getByName('ultima_transicao_por')) {
      col.fields.add(new TextField({ name: 'ultima_transicao_por', max: 120 }))
    }
    if (!col.fields.getByName('adiamentos')) {
      col.fields.add(new NumberField({ name: 'adiamentos', onlyInt: true, min: 0 }))
    }
    if (!col.fields.getByName('encerrado_em')) {
      col.fields.add(new DateField({ name: 'encerrado_em' }))
    }
    if (!col.fields.getByName('concluido_em')) {
      col.fields.add(new DateField({ name: 'concluido_em' }))
    }

    // ---- a edição passa a ser permitida no nível da coleção; a REGRA é do hook ----
    // (alçada + motivo + transição válida + posse). Sem a linha de alçada correspondente, o
    // hook nega — fail-closed preservado.
    col.updateRule =
      "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
      "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)"
    app.save(col)

    // ---- alçadas novas: uma por transição, para a matriz dizer quem pode o quê ----
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'followup',
        acao: 'adiar_followup',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono da oportunidade e gestor/admin; motivo >= 10 obrigatório; nova data obrigatória; de→para na Trilha',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-002)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'followup',
        acao: 'encerrar_followup',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono da oportunidade e gestor/admin; motivo >= 10 obrigatório; não apaga — encerra com histórico',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-002)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'followup',
        acao: 'reabrir_followup',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono da oportunidade e gestor/admin; motivo >= 10 obrigatório; histórico anterior preservado',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-002)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'followup',
        acao: 'concluir_followup',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono da oportunidade e gestor/admin; registra que a ação foi feita; motivo opcional',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-002)',
        responsavel: 'Fábio',
      },
    ]
    for (const a of acoes) {
      let existe = null
      try {
        existe = app.findFirstRecordByData('matriz_alcadas', 'acao', a.acao)
      } catch (_) {
        existe = null
      }
      if (existe) continue
      const r = new Record(matriz)
      r.set('superficie', a.superficie)
      r.set('acao', a.acao)
      r.set('papel_minimo', a.papel_minimo)
      r.set('alcada_extra', a.alcada_extra)
      r.set('fonte', a.fonte)
      r.set('responsavel', a.responsavel)
      app.save(r)
    }

    // ---- registros já existentes ganham os campos novos coerentes ----
    let existentes = []
    try {
      existentes = app.findRecordsByFilter('followups', '', '-created', 500, 0)
    } catch (_) {
      existentes = []
    }
    for (const f of existentes) {
      if (f.getInt('adiamentos') === 0 && !f.getString('motivo_ultima_transicao')) {
        f.set('adiamentos', 0)
        app.save(f)
      }
    }
  },
  (app) => {
    for (const acao of [
      'adiar_followup',
      'encerrar_followup',
      'reabrir_followup',
      'concluir_followup',
    ]) {
      try {
        app.delete(app.findFirstRecordByData('matriz_alcadas', 'acao', acao))
      } catch (_) {}
    }
    const col = app.findCollectionByNameOrId('followups')
    for (const campo of [
      'motivo_ultima_transicao',
      'ultima_transicao_em',
      'ultima_transicao_por',
      'adiamentos',
      'encerrado_em',
      'concluido_em',
    ]) {
      try {
        col.fields.removeByName(campo)
      } catch (_) {}
    }
    col.updateRule = null
    app.save(col)
  },
)
