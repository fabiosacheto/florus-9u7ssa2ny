/// <reference path="../pb_data/types.d.ts" />
// T-F2-001 — Cadastro governado de produtos (SPEC-2-001, CA-2-001/002/003).
// Coleção `produtos`: catálogo piloto com fonte, vigência e responsável por item.
// RLS (padrão Fase 1): vendedor lê SOMENTE itens aprovados; gestor/admin lêem tudo;
// criação/edição restritas a gestor/admin (responsável por produto/preço); exclusão
// bloqueada (RN-2.005 — retenção; item sai por substituição com trilha substituido_por).
// Estados: rascunho | pendente_aprovacao | aprovado | substituido (RN-2.001/2.002).
// Pendências nomeadas em pendencias (JSON) — campo ausente nunca é usado em silêncio.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'produtos',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (status = 'aprovado' && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (status = 'aprovado' && @request.auth.role = 'vendedor')",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null,
      fields: [
        { name: 'produto_id', type: 'text', required: true },
        { name: 'nome', type: 'text', required: true },
        { name: 'linha', type: 'text', required: true },
        { name: 'sku', type: 'text', required: true },
        { name: 'unidade', type: 'select', maxSelect: 1, values: ['mL', 'g'] },
        { name: 'densidade', type: 'number' },
        { name: 'preco_kg', type: 'number' },
        { name: 'lote_minimo', type: 'number' },
        { name: 'taxas', type: 'json' },
        { name: 'fonte', type: 'text' },
        { name: 'vigencia_fim', type: 'date' },
        {
          name: 'status',
          type: 'select',
          maxSelect: 1,
          values: ['rascunho', 'pendente_aprovacao', 'aprovado', 'substituido'],
        },
        { name: 'pendencias', type: 'json' },
        { name: 'versao', type: 'number' },
        { name: 'substituido_por', type: 'text' },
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
        'CREATE UNIQUE INDEX idx_produtos_produto_id ON produtos (produto_id)',
        'CREATE INDEX idx_produtos_sku ON produtos (sku)',
        'CREATE INDEX idx_produtos_status ON produtos (status)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('produtos')
    app.delete(collection)
  },
)
