/* T-F2-005 — Política de investimento (SPEC-2-003; RN-2.012/2.014).
   Cadastro GOVERNADO das faixas da política: limiares com semântica definida pelo
   responsável (I7: Fábio/admin). Os limiares R$ 30/100/150 mil do escopo são
   PARÂMETRO — a semântica de cada faixa é decisão do champion, nunca inventada.
   I6 do champion (19/10): ainda SEM política cadastrada → a comparação nasce em
   revisao_de_preco (o hook calcula o total mas não publica comparação).
   Estrutura pronta para o champion cadastrar as faixas quando decidir.
   Exclusão bloqueada (retenção); rollback de política = nova versão (padrão T-F1-009). */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'politica_investimento',
      type: 'base',
      listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null, // retenção
      fields: [
        { name: 'nome', type: 'text', required: true },
        { name: 'limiares', type: 'json', maxSize: 0 }, // [{ate: 30000, descricao: "..."}, ...] ordenado
        { name: 'ativo', type: 'bool' },
        { name: 'fonte', type: 'text' },
        { name: 'vigencia_fim', type: 'date' },
        { name: 'pendencias', type: 'json', maxSize: 0 },
        { name: 'responsavel_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'responsavel_nome', type: 'text' },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE INDEX idx_politica_ativo ON politica_investimento (ativo)'],
    })
    app.save(collection)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('politica_investimento')
    app.delete(col)
  },
)
