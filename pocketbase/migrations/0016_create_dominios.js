/// <reference path="../pb_data/types.d.ts" />
// T-F2-001 — Emenda champion (09/10/2026): cadastro governado de LINHAS e FONTES.
// Pedido do champion: "um local para fazer esse tipo de cadastro (inclusão, alteração
// e exclusão)" — a lista de Linhas deixa de ser fixa no código e passa a ser governada:
// gestor/admin incluem/alteram/excluem pela tela Catálogo > Linhas e Fontes.
// Coleção `dominios`: tipo (linha|fonte), valor (nome), ativo (exclusão lógica —
// histórico preservado), ordenação e responsável. Exclusão física BLOQUEADA (retenção,
// mesmo padrão de produtos/pedidos); "excluir" = desativar.
// RLS: leitura para todos autenticados (vendedor precisa das listas para o pedido);
// escrita só gestor/admin. Auditoria server-side via hook validacao_dominios.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'dominios',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null,
      fields: [
        {
          name: 'tipo',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['linha', 'fonte'],
        },
        { name: 'valor', type: 'text', required: true, min: 2, max: 60 },
        { name: 'ativo', type: 'bool' },
        { name: 'ordem', type: 'number' },
        {
          name: 'responsavel_id',
          type: 'relation',
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'responsavel_nome', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_dominios_tipo_valor ON dominios (tipo, valor)',
        'CREATE INDEX idx_dominios_tipo_ativo ON dominios (tipo, ativo)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('dominios')
    app.delete(collection)
  },
)

// ---------- Semente idempotente: 10 linhas da tabela jan-2025 + fontes padrão ----------
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('dominios')
    const linhas = [
      'Capilar',
      'Facial',
      'Corporal',
      'Perfumaria',
      'Barba',
      'Bucal',
      'Íntimo',
      'Desodorante',
      'Solar',
      'Outros',
    ]
    const fontes = [
      'Tabela jan-2025 (Excel controlado)',
      'Catálogo do cliente',
      'Cotação anterior da Florus',
      'Outra (especificar)',
    ]
    let ordem = 1
    for (const valor of linhas) {
      try {
        app.findFirstRecordByData('dominios', 'valor', valor)
      } catch (_) {
        const r = new Record(col)
        r.set('tipo', 'linha')
        r.set('valor', valor)
        r.set('ativo', true)
        r.set('ordem', ordem)
        r.set('responsavel_nome', 'semente (tabela jan-2025)')
        app.save(r)
      }
      ordem++
    }
    for (const valor of fontes) {
      try {
        app.findFirstRecordByData('dominios', 'valor', valor)
      } catch (_) {
        const r = new Record(col)
        r.set('tipo', 'fonte')
        r.set('valor', valor)
        r.set('ativo', true)
        r.set('ordem', ordem)
        r.set('responsavel_nome', 'semente (padrão Florus)')
        app.save(r)
      }
      ordem++
    }
  },
  (app) => {
    // down: remove apenas as sementes
    try {
      const col = app.findCollectionByNameOrId('dominios')
      const seeds = app.findRecordsByFilter('dominios', "responsavel_nome ~ 'semente'", '', 100, 0)
      for (const s of seeds) app.delete(s)
    } catch (_) {}
  },
)
