// 0062_handoff_ajustar_prazo.js
// T-F4-006 (SPEC-4-003, onda 6) — a alçada de AJUSTAR O PRAZO de um encaminhamento.
//
// POR QUE ESTA MIGRATION EXISTE, separada da 0061: a 0061 já tinha sido aplicada quando o
// ajuste de prazo entrou no recorte. Alterar a 0061 depois de aplicada não muda nada no banco —
// a regra que vale é a do arquivo quando ele rodou. Por isso a alçada nova entra AQUI.
//
// A REGRA: ajustar o prazo combinado com a área é do GESTOR (ou admin), com motivo escrito e
// registro na Trilha. O vendedor pede ao gestor. Fail-closed: sem a alçada cadastrada, a rota
// `/handoff/ajustar-prazo` recusa.

migrate(
  (app) => {
    const alc = app.findCollectionByNameOrId('matriz_alcadas')
    const existentes = []
    for (const r of app.findAllRecords('matriz_alcadas')) existentes.push(r.getString('acao'))
    if (existentes.indexOf('ajustar_prazo_handoff') < 0) {
      const r = new Record(alc)
      r.set('superficie', 'handoff')
      r.set('acao', 'ajustar_prazo_handoff')
      r.set('papel_minimo', 'gestor')
      r.set('fonte', 'T-F4-006 (SPEC-4-003) — prazo combinado com a área')
      app.save(r)
    }
    console.log('0062: alçada ajustar_prazo_handoff (gestor)')
  },
  (app) => {
    try {
      for (const r of app.findAllRecords('matriz_alcadas')) {
        if (r.getString('acao') === 'ajustar_prazo_handoff') app.delete(r)
      }
    } catch (_) {}
  },
)
