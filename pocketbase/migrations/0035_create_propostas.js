/// <reference path="../pb_data/types.d.ts" />
// T-F3-003 — Proposta montada a partir do pedido, do catálogo e do conteúdo aprovado
// (SPEC-3-002, onda 3; CA-3-007/008/010).
//
// Coleção `propostas`: UMA proposta por versão. Cada registro é o documento MONTADO e
// CONGELADO (snapshot): blocos de conteúdo aprovado, tabela de produtos com preço/kg e
// unitário do momento da montagem, totais com componentes separados, condições de
// pagamento e validade. Mudar o catálogo depois NÃO altera proposta já montada — é o que
// permite provar o que o cliente recebeu.
//
// RLS (padrão Fases 1–2): vendedor vê e monta SOMENTE as suas; gestor/admin veem tudo;
// exclusão BLOQUEADA (retenção) — proposta sai de cena por substituição (`substituido_por`).
// Estados: rascunho | revisada | enviada | substituida (RN-3.005: nasce rascunho e não
// envia antes da revisão do vendedor; o ENVIO em si é a SPEC-3-004).
//
// CONDIÇÕES DE PAGAMENTO (decisão do champion 29/10/2026, autorização da T-F3-003):
//   padrão = 80% no aceite da proposta + 20% no término da produção, antes da saída das
//   mercadorias. O vendedor PODE alterar a divisão, mas a alteração só vale com aprovação
//   de um GESTOR (e ninguém aprova a própria alteração) — sem aprovação a proposta não
//   avança para envio.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'propostas',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      createRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
      updateRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      deleteRule: null,
      fields: [
        { name: 'proposta_id', type: 'text', required: true },
        { name: 'pedido_id', type: 'text', required: true },
        { name: 'vendedor_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'cliente_nome', type: 'text' },
        { name: 'nome_projeto', type: 'text' },
        {
          name: 'estado',
          type: 'select',
          maxSelect: 1,
          values: ['rascunho', 'revisada', 'enviada', 'substituida'],
        },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'versao_anterior', type: 'text' },
        { name: 'blocos', type: 'json', maxSize: 0 },
        { name: 'produtos', type: 'json', maxSize: 0 },
        { name: 'totais', type: 'json', maxSize: 0 },
        { name: 'investimento_id', type: 'text' },
        { name: 'investimento_estado', type: 'text' },
        { name: 'condicoes', type: 'json', maxSize: 0 },
        {
          name: 'condicoes_estado',
          type: 'select',
          maxSelect: 1,
          values: ['padrao', 'aguardando_aprovacao', 'aprovada'],
        },
        { name: 'validade_dias', type: 'number', onlyInt: true },
        { name: 'data_proposta', type: 'date' },
        { name: 'validade_ate', type: 'date' },
        { name: 'pendencias', type: 'json', maxSize: 0 },
        { name: 'pendencias_envio', type: 'json', maxSize: 0 },
        { name: 'revisado_por', type: 'text' },
        { name: 'revisado_em', type: 'date' },
        { name: 'fonte', type: 'text' },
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
        'CREATE UNIQUE INDEX idx_propostas_proposta_id ON propostas (proposta_id)',
        'CREATE INDEX idx_propostas_pedido ON propostas (pedido_id)',
        'CREATE INDEX idx_propostas_estado ON propostas (estado)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('propostas')
    app.delete(collection)
  },
)
