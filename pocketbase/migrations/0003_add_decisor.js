// pocketbase/migrations/0003_add_decisor.js
// Adiciona campo eh_decisor e decisor_nome ao pedido
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('eh_decisor')) {
      col.fields.add(
        new SelectField({
          name: 'eh_decisor',
          values: ['sim', 'nao'],
          maxSelect: 1,
        }),
      )
    }

    if (!col.fields.getByName('decisor_nome')) {
      col.fields.add(new TextField({ name: 'decisor_nome' }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('eh_decisor')
    } catch (_) {}
    try {
      col.fields.removeByName('decisor_nome')
    } catch (_) {}
    app.save(col)
  },
)
