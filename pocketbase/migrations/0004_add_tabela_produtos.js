// pocketbase/migrations/0004_add_tabela_produtos.js
// Adiciona campo produtos (JSON) ao pedido para a tabela de avaliação
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('produtos')) {
      col.fields.add(new JSONField({ name: 'produtos' }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('produtos')
    } catch (_) {}
    app.save(col)
  },
)
