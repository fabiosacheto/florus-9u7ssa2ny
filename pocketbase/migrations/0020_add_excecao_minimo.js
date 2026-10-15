/* T-F2-003 (correção da prova CP-F2-005) — campo de exceção do mínimo.
   RN-2.008: manter o pedido do cliente abaixo do lote mínimo é EXCEÇÃO auditada —
   precisa de campo persistido (a flag enviada no body não sobrevivia ao PATCH). */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('composicao')
    if (!col.fields.getByName('excecao_minimo')) {
      col.fields.add(new BoolField({ name: 'excecao_minimo' }))
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('composicao')
    col.fields.removeByName('excecao_minimo')
    app.save(col)
  },
)
