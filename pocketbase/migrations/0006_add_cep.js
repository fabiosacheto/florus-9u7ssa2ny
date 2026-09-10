// pocketbase/migrations/0006_add_cep.js
// Adiciona o campo endereco_cep ao pedido
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('endereco_cep')) {
      col.fields.add(new TextField({ name: 'endereco_cep', type: 'text', required: false }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('endereco_cep')
    } catch (_) {}
    app.save(col)
  },
)
