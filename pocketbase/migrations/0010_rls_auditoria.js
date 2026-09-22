// pocketbase/migrations/0010_rls_auditoria.js
// T-F1-007 — RLS inicial, auditoria e recuperação (decisões do champion, 2026-09-21):
// - Papéis: lead, vendedor, gestor, admin (campo extensível — o sistema será usado
//   por toda a empresa: do pré-atendimento à logística, nas fases seguintes).
// - Vendedor vê SÓ os pedidos dos seus clientes; compartilhamento/troca pelo gestor
//   (campo acesso_extra, auditado).
// - Retenção: para sempre — pedidos e auditoria não têm exclusão (deleteRule nula
//   + hook de bloqueio).
// - Auditoria: coleção dedicada; escrita somente por hooks do servidor.
// - Usuários de teste liberados no preview (senha 12345678).
migrate(
  (app) => {
    // 1. Papel na coleção users
    const users = app.findCollectionByNameOrId('users')
    if (!users.fields.getByName('role')) {
      users.fields.add(
        new SelectField({
          name: 'role',
          maxSelect: 1,
          required: false,
          values: ['lead', 'vendedor', 'gestor', 'admin'],
        }),
      )
    }
    users.listRule =
      "id = @request.auth.id || @request.auth.role = 'gestor' || @request.auth.role = 'admin'"
    users.viewRule =
      "id = @request.auth.id || @request.auth.role = 'gestor' || @request.auth.role = 'admin'"
    users.createRule = "@request.auth.role = 'admin' || @request.auth.role = 'gestor'"
    users.updateRule = "id = @request.auth.id || @request.auth.role = 'admin'"
    users.deleteRule = null
    app.save(users)

    // 2. Compartilhamento + RLS em pedidos
    const pedidos = app.findCollectionByNameOrId('pedidos')
    if (!pedidos.fields.getByName('acesso_extra')) {
      pedidos.fields.add(
        new RelationField({
          name: 'acesso_extra',
          collectionId: users.id,
          maxSelect: 99,
          required: false,
        }),
      )
    }
    const podeVer =
      "(vendedor_id = @request.auth.id || @request.auth.role = 'gestor' || @request.auth.role = 'admin' || acesso_extra ?= @request.auth.id)"
    pedidos.listRule = podeVer
    pedidos.viewRule = podeVer
    pedidos.createRule =
      "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id) || @request.auth.role = 'gestor' || @request.auth.role = 'admin'"
    // A escrita é refinada por hook: vendedor não muda responsável nem compartilhamento.
    pedidos.updateRule = podeVer
    // Retenção: nenhum papel exclui pedidos.
    pedidos.deleteRule = null
    app.save(pedidos)

    // 3. Coleção auditoria (escrita só por hooks; leitura gestor/admin)
    let aud = null
    try {
      aud = app.findCollectionByNameOrId('auditoria')
    } catch (_) {
      aud = null
    }
    if (!aud) {
      aud = new Collection({
        type: 'base',
        name: 'auditoria',
        listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
        viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          new TextField({ name: 'event_id', required: true, max: 30 }),
          new TextField({ name: 'ator_id', max: 30 }),
          new TextField({ name: 'ator_nome', max: 200 }),
          new TextField({ name: 'ator_papel', max: 30 }),
          new TextField({ name: 'acao', max: 30 }),
          new TextField({ name: 'pedido_id_ref', max: 30 }),
          new TextField({ name: 'campo', max: 60 }),
          new TextField({ name: 'antes', max: 2000 }),
          new TextField({ name: 'depois', max: 2000 }),
          new TextField({ name: 'motivo', max: 500 }),
          new NumberField({ name: 'versao' }),
          new TextField({ name: 'resultado', max: 20 }),
        ],
        indexes: ['CREATE UNIQUE INDEX idx_auditoria_event_id ON auditoria (event_id)'],
      })
      app.save(aud)
    }

    // 4. Champion como administrador
    try {
      const fabio = app.findFirstRecordByFilter('users', "email = 'fabio@florus.com.br'")
      if (fabio && !fabio.get('role')) {
        fabio.set('role', 'admin')
        app.save(fabio)
      }
    } catch (_) {}

    // 5. Usuários de teste (preview)
    const seed = [
      { email: 'vendedor@teste.florus.com.br', nome: 'Vendedor Teste', role: 'vendedor' },
      { email: 'gestor@teste.florus.com.br', nome: 'Gestor Teste', role: 'gestor' },
      { email: 'admin@teste.florus.com.br', nome: 'Admin Teste', role: 'admin' },
    ]
    for (const s of seed) {
      let existe = null
      try {
        existe = app.findFirstRecordByFilter('users', "email = '" + s.email + "'")
      } catch (_) {
        existe = null
      }
      if (!existe) {
        const u = new Record(users)
        u.set('email', s.email)
        u.set('name', s.nome)
        u.set('role', s.role)
        u.setVerified(true)
        u.setPassword('12345678')
        app.save(u)
      }
    }
  },
  (app) => {
    // Down: remove papel, compartilhamento e a coleção de auditoria
    const users = app.findCollectionByNameOrId('users')
    try {
      users.fields.removeByName('role')
    } catch (_) {}
    app.save(users)

    const pedidos = app.findCollectionByNameOrId('pedidos')
    try {
      pedidos.fields.removeByName('acesso_extra')
    } catch (_) {}
    pedidos.listRule = "@request.auth.id != ''"
    pedidos.viewRule = "@request.auth.id != ''"
    pedidos.createRule = "@request.auth.id != ''"
    pedidos.updateRule = "@request.auth.id != ''"
    pedidos.deleteRule = "@request.auth.id != ''"
    app.save(pedidos)

    try {
      const aud = app.findCollectionByNameOrId('auditoria')
      app.delete(aud)
    } catch (_) {}
  },
)
