/// <reference path="../pb_data/types.d.ts" />
// T-F1-009 — Rollback aprovado (CA-1-017, RN-1.015).
// Campo rollback_de em pedidos: quando uma nova versão é criada como REVERSÃO de
// uma versão anterior, guarda o pedido_id restaurado. Histórico nunca é apagado —
// o rollback é uma nova versão com linhagem própria.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    col.fields.add(new Field({ type: 'text', name: 'rollback_de' }))
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    col.fields.removeByName('rollback_de')
    app.save(col)
  },
)
