// pocketbase/migrations/0001_create_pedidos.js
migrate(
  (app) => {
    const collection = new Collection({
      name: 'pedidos',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: "@request.auth.id != ''",
      updateRule: "@request.auth.id != ''",
      deleteRule: "@request.auth.id != ''",
      fields: [
        {
          name: 'pedido_id',
          type: 'text',
          required: true,
          unique: true,
        },
        {
          name: 'intencao',
          type: 'text',
          required: true,
        },
        {
          name: 'empresa',
          type: 'text',
          required: true,
        },
        {
          name: 'contato',
          type: 'text',
          required: true,
        },
        {
          name: 'prazo',
          type: 'text',
        },
        {
          name: 'produto',
          type: 'text',
          required: true,
        },
        {
          name: 'sku',
          type: 'text',
        },
        {
          name: 'volumetria',
          type: 'text',
        },
        {
          name: 'quantidade',
          type: 'number',
        },
        {
          name: 'orcamento',
          type: 'number',
        },
        {
          name: 'decisor',
          type: 'text',
        },
        {
          name: 'origem',
          type: 'text',
        },
        {
          name: 'estado',
          type: 'select',
          required: true,
          values: ['rascunho', 'pendente', 'revisao_necessaria', 'pronto_para_atendimento'],
          maxSelect: 1,
        },
        {
          name: 'vendedor_id',
          type: 'relation',
          required: true,
          collectionId: '_pb_users_auth_',
          cascadeDelete: true,
          maxSelect: 1,
        },
        {
          name: 'created',
          type: 'autodate',
          onCreate: true,
          onUpdate: false,
        },
        {
          name: 'updated',
          type: 'autodate',
          onCreate: true,
          onUpdate: true,
        },
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('pedidos')
    app.delete(collection)
  },
)
