// pocketbase/migrations/0008_add_campos_projeto.js
// Correção de bug (2026-09-21): os campos sobre_projeto, data_pronto e origem_contato
// existiam no formulário (v0.0.26 / v0.0.33) mas NUNCA foram criados como colunas da
// coleção `pedidos` — o PocketBase descartava os valores em silêncio e, ao carregar o
// pedido para edição, os campos voltavam vazios. Esta migration cria as colunas.
// ATENÇÃO: o conteúdo digitado antes desta correção não foi persistido e não pode ser
// recuperado — os pedidos antigos precisam ter esses campos preenchidos novamente.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('sobre_projeto')) {
      col.fields.add(new TextField({ name: 'sobre_projeto', type: 'text', required: false }))
    }
    if (!col.fields.getByName('data_pronto')) {
      col.fields.add(new TextField({ name: 'data_pronto', type: 'text', required: false }))
    }
    if (!col.fields.getByName('origem_contato')) {
      col.fields.add(new TextField({ name: 'origem_contato', type: 'text', required: false }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('sobre_projeto')
    } catch (_) {}
    try {
      col.fields.removeByName('data_pronto')
    } catch (_) {}
    try {
      col.fields.removeByName('origem_contato')
    } catch (_) {}
    app.save(col)
  },
)
