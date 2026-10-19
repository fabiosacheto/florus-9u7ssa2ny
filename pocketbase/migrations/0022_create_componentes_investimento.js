/* T-F2-005 — Cadastro governado de componentes do investimento (SPEC-2-003).
   Cada componente tem regra (valor fixo ou fórmula), fonte, vigência e responsável
   (I7 do champion: Fábio/admin, como em produto/preço). Componente sem cadastro →
   pendente no cálculo, NUNCA estimado (RN-2.011). Exclusão bloqueada (retenção).
   Semente dos serviços adicionais (I5 do champion, tabela jan-2025) na migration 0023. */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'componentes_investimento',
      type: 'base',
      listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null, // retenção
      fields: [
        { name: 'componente_id', type: 'text', required: true }, // ex.: lacre
        { name: 'nome', type: 'text', required: true }, // ex.: Lacre
        {
          name: 'regra',
          type: 'select',
          values: ['valor_fixo', 'por_unidade', 'formula'],
          maxSelect: 1,
          required: true,
        },
        { name: 'valor', type: 'number', onlyInt: false }, // valor por unidade (por_unidade) ou fixo
        { name: 'formula', type: 'text' }, // ex.: "custo_cotacao" (referência ao custo da Cotação)
        { name: 'fonte', type: 'text', required: true },
        { name: 'vigencia_fim', type: 'date' },
        { name: 'ativo', type: 'bool' },
        { name: 'pendencias', type: 'json', maxSize: 0 },
        { name: 'responsavel_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'responsavel_nome', type: 'text' },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_componentes_id ON componentes_investimento (componente_id)',
        'CREATE INDEX idx_componentes_ativo ON componentes_investimento (ativo)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('componentes_investimento')
    app.delete(col)
  },
)
