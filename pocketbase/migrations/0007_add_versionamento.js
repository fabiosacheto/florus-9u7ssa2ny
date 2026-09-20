// pocketbase/migrations/0007_add_versionamento.js
// Campos de linhagem do pedido (decisão do champion, 2026-09-19):
// - substituido_por: número do pedido que substituiu este (vazio = vigente)
// - pedido_origem: número do pedido original da linhagem (vazio = pedido original)
// - versao: 1 = original; 2, 3... = cada alteração enviada
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('substituido_por')) {
      col.fields.add(new TextField({ name: 'substituido_por', type: 'text', required: false }))
    }
    if (!col.fields.getByName('pedido_origem')) {
      col.fields.add(new TextField({ name: 'pedido_origem', type: 'text', required: false }))
    }
    if (!col.fields.getByName('versao')) {
      col.fields.add(new NumberField({ name: 'versao', type: 'number', required: false }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('substituido_por')
    } catch (_) {}
    try {
      col.fields.removeByName('pedido_origem')
    } catch (_) {}
    try {
      col.fields.removeByName('versao')
    } catch (_) {}
    app.save(col)
  },
)
