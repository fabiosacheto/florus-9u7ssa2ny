// pocketbase/migrations/0009_add_nome_projeto.js
// Campo "Nome do Projeto" (decisão do champion, 2026-09-21): identifica o pedido
// por projeto para facilitar o entendimento do vendedor e a seleção ao carregar
// um pedido em andamento. Exibição com fallback "Projeto sem nome" quando vazio.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('nome_projeto')) {
      col.fields.add(new TextField({ name: 'nome_projeto', type: 'text', required: false }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('nome_projeto')
    } catch (_) {}
    app.save(col)
  },
)
