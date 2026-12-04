// 0056_handoff_areas.js
// T-F4-005 (SPEC-4-003, onda 5) — ENCAMINHAMENTO DO PEDIDO PARA AS ÁREAS.
//
// DECISÃO DO CHAMPION (04/12/2026), depois de entregar o documento Tipos_de_Pedidos.md:
//
//   "Você deve seguir com o encaminhamento de todas as áreas descritas no documento, como por
//    exemplo: Financeiro, Logística, Área Técnica, Vendas, Regulatórios, PCP, Envase, P&D,
//    Produção, etc."
//
// Eram 4 áreas no escopo (P&D, Regulatório, PCP, Produção). São 10 no processo real. A lista abaixo
// é o PONTO DE PARTIDA CONFIGURÁVEL — ele mesmo disse "como por exemplo … etc.", então a lista não
// é fechada: novas áreas entram por configuração, sem migration.
//
// O QUE ESTA MIGRATION CRIA
//   • `areas_handoff`      — o catálogo de áreas e o pacote mínimo de cada uma (configurável)
//   • `handoffs`           — um encaminhamento por pedido + área, com estado, responsável e prazo
//   • `users.areas`        — a(s) área(s) da pessoa. NÃO se cria papel novo: a precedência
//                            vendedor → gestor → admin está provada e um papel desconhecido é
//                            recusado antes do hook (lição da T-F4-004: não criar papel "financeiro").
//   • 4 alçadas de handoff, todas fail-closed.
//
// O QUE ELA NÃO FAZ: não inventa o fluxo interno de nenhuma área. Área sem responsável fica como
// pendência nomeada (RN-4.015) — o pacote diz o que ela recebe, não como ela trabalha por dentro.

migrate(
  (app) => {
    // ---------------------------------------------------------------- users.areas
    const users = app.findCollectionByNameOrId('users')
    if (!users.fields.getByName('areas')) {
      users.fields.add(
        new SelectField({
          name: 'areas',
          values: [
            'vendas',
            'financeiro',
            'regulatorio',
            'pd_laboratorio',
            'area_tecnica',
            'pcp',
            'producao',
            'envase',
            'compras_estoque',
            'logistica',
          ],
          maxSelect: 1,
          required: false,
        }),
      )
    }
    app.save(users)

    // ---------------------------------------------------------------- areas_handoff
    if (!app.hasTable('areas_handoff')) {
      const areas = new Collection({
        name: 'areas_handoff',
        type: 'base',
        listRule: "@request.auth.id != ''",
        viewRule: "@request.auth.id != ''",
        createRule: "@request.auth.role = 'admin' || @request.auth.role = 'gestor'",
        updateRule: "@request.auth.role = 'admin' || @request.auth.role = 'gestor'",
        deleteRule: null,
        fields: [
          { name: 'codigo', type: 'text', required: true, max: 60 },
          { name: 'nome', type: 'text', required: true, max: 120 },
          { name: 'pacote', type: 'text', required: false, max: 4000 },
          {
            name: 'responsavel_padrao',
            type: 'text',
            required: false,
            max: 120,
          },
          { name: 'prazo_padrao_dias', type: 'number', required: false, min: 0, onlyInt: true },
          { name: 'ordem', type: 'number', required: false, min: 0, onlyInt: true },
          { name: 'ativo', type: 'bool', required: false },
          { name: 'observacao', type: 'text', required: false, max: 1000 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_areas_handoff_codigo ON areas_handoff (codigo)',
          'CREATE INDEX idx_areas_handoff_ordem ON areas_handoff (ordem)',
        ],
      })
      app.save(areas)
    }

    // ---------------------------------------------------------------- handoffs
    if (!app.hasTable('handoffs')) {
      const handoffs = new Collection({
        name: 'handoffs',
        type: 'base',
        // cada área vê o que é dela; gestor/admin veem tudo
        listRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id) || area ?= @request.auth.areas",
        viewRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id) || area ?= @request.auth.areas",
        // todo movimento passa pelo hook (que decide alçada e posse) — RLS aberta aqui para o
        // hook conseguir aplicar a regra e gravar a Trilha; o painel não fala com a coleção direto.
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: 'handoff_id', type: 'text', required: true, max: 40 },
          { name: 'pedido_id', type: 'text', required: true, max: 40 },
          { name: 'pedido_record', type: 'text', required: false, max: 20 },
          { name: 'proposta_id', type: 'text', required: false, max: 60 },
          { name: 'cliente_nome', type: 'text', required: false, max: 200 },
          { name: 'vendedor_id', type: 'text', required: false, max: 20 },
          { name: 'area', type: 'text', required: true, max: 60 },
          { name: 'area_nome', type: 'text', required: false, max: 120 },
          { name: 'pacote', type: 'text', required: false, max: 8000 },
          { name: 'responsavel', type: 'text', required: false, max: 200 },
          { name: 'prazo_em', type: 'date', required: false },
          {
            name: 'estado',
            type: 'select',
            required: false,
            maxSelect: 1,
            values: ['enviado', 'aceito', 'recusado', 'concluido'],
          },
          { name: 'motivo_recusa', type: 'text', required: false, max: 2000 },
          { name: 'devolvido_a', type: 'text', required: false, max: 120 },
          { name: 'devolvido_em', type: 'date', required: false },
          { name: 'aceito_por', type: 'text', required: false, max: 200 },
          { name: 'aceito_em', type: 'date', required: false },
          { name: 'concluido_por', type: 'text', required: false, max: 200 },
          { name: 'concluido_em', type: 'date', required: false },
          { name: 'enviado_por', type: 'text', required: false, max: 200 },
          { name: 'enviado_em', type: 'date', required: false },
          { name: 'rodada', type: 'number', required: false, min: 1, onlyInt: true },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_handoff_id ON handoffs (handoff_id)',
          // UM encaminhamento ATIVO por pedido + área (CA-4-014). Recusado não conta.
          "CREATE UNIQUE INDEX idx_handoff_ativo_por_area ON handoffs (pedido_id, area) WHERE estado != 'recusado'",
          'CREATE INDEX idx_handoff_pedido ON handoffs (pedido_id)',
          'CREATE INDEX idx_handoff_area ON handoffs (area)',
        ],
      })
      app.save(handoffs)
    }

    // ---------------------------------------------------------------- alçadas
    const alc = app.findCollectionByNameOrId('matriz_alcadas')
    const existentes = []
    try {
      for (const r of app.findAllRecords('matriz_alcadas')) existentes.push(r.getString('acao'))
    } catch (_) {}
    const novas = [
      ['enviar_handoff', 'gestor'],
      ['aceitar_handoff', 'vendedor'],
      ['recusar_handoff', 'vendedor'],
      ['concluir_handoff', 'vendedor'],
    ]
    for (const [acao, papel] of novas) {
      if (existentes.indexOf(acao) >= 0) continue
      const r = new Record(alc)
      r.set('superficie', 'handoff')
      r.set('acao', acao)
      r.set('papel_minimo', papel)
      r.set('fonte', 'T-F4-005 (SPEC-4-003) — encaminhamento para as áreas')
      app.save(r)
    }
    console.log('0056: handoffs, areas_handoff, users.areas e 4 alçadas criadas')
  },
  (app) => {
    try {
      app.deleteTable('handoffs')
    } catch (_) {}
    try {
      app.deleteTable('areas_handoff')
    } catch (_) {}
    try {
      for (const r of app.findAllRecords('matriz_alcadas')) {
        const a = r.getString('acao')
        if (
          ['enviar_handoff', 'aceitar_handoff', 'recusar_handoff', 'concluir_handoff'].indexOf(a) >=
          0
        ) {
          app.delete(r)
        }
      }
    } catch (_) {}
  },
)
