/// <reference path="../pb_data/types.d.ts" />
// T-F3-001 — Conteúdo aprovado: blocos da proposta e do folder (SPEC-3-001, onda 1).
// Coleção `conteudos`: cada bloco de texto da proposta e do folder é um documento
// versionado com fonte, vigência, responsável e estado de aprovação. Nada entra em
// proposta/folder sem estar `aprovado` (RN-3.001/3.002, padrão RQ-004 da Fase 2).
// RLS (padrão Fases 1–2): vendedor lê SOMENTE blocos aprovados; gestor/admin leem tudo;
// criação/edição restritas a gestor/admin (quem aprova o conteúdo); exclusão BLOQUEADA
// (retenção, RQ-011) — bloco sai de cena por substituição com trilha `substituido_por`.
// Estados: rascunho | pendente_aprovacao | aprovado | substituido (RN-3.001).
// Decisões do champion (2026-10-28, formulário de autorização da T-F3-001):
//   6 blocos de proposta · 5 blocos de folder · gestor/admin aprova todos os blocos ·
//   três fontes declaradas por bloco · vigência padrão 31/12/2026 editável por bloco.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'conteudos',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (status = 'aprovado' && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (status = 'aprovado' && @request.auth.role = 'vendedor')",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null,
      fields: [
        { name: 'conteudo_id', type: 'text', required: true },
        {
          name: 'tipo',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['proposta', 'folder'],
        },
        { name: 'bloco', type: 'text', required: true, min: 2, max: 60 },
        { name: 'titulo', type: 'text' },
        { name: 'corpo', type: 'text' },
        { name: 'fonte', type: 'text' },
        { name: 'vigencia_fim', type: 'date' },
        {
          name: 'status',
          type: 'select',
          maxSelect: 1,
          values: ['rascunho', 'pendente_aprovacao', 'aprovado', 'substituido'],
        },
        { name: 'pendencias', type: 'json' },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'versao_anterior', type: 'text' },
        { name: 'ordem', type: 'number', onlyInt: true },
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
        'CREATE UNIQUE INDEX idx_conteudos_conteudo_id ON conteudos (conteudo_id)',
        'CREATE INDEX idx_conteudos_tipo_bloco ON conteudos (tipo, bloco)',
        'CREATE INDEX idx_conteudos_status ON conteudos (status)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('conteudos')
    app.delete(collection)
  },
)
