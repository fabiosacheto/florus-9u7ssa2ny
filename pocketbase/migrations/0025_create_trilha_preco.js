/* T-F2-006 — Trilha de preço: duas aprovações, exceções e rollback
   (SPEC-2-003, onda 6; CA-2-015/016/018).
   Coleção `trilha_preco`: cada alteração de preço de produto do catálogo passa por
   DUAS aprovações de pessoas distinas antes de ficar disponível para consumo
   (AC-011/RN-2.013) — com uma aprovação só, o catálogo continua no preço antigo.
   Decisões do champion (20/10, formulário):
   D1: 1ª aprovação = quem propõe (gestor OU admin); 2ª aprovação = pessoa DISTINTA
       do OUTRO papel (Gestor + admin), sem faixa de valor (D2: duas sempre).
   D3: exceção de preço/piso só pode ser aprovada (2ª) pelo ADMIN (Fábio) — e deve
       ser proposta pelo gestor (o admin não aprova exceção dele mesmo).
   D4: rollback por gestor/admin com motivo — novo registro restaurando o preço
       anterior aprovado, histórico íntegro (padrão T-F1-009/RN-2.015).
   D5: sem vigência extra na trilha — o preço aprovado vale até a próxima alteração.
   RLS: leitura/escrita SOMENTE gestor/admin (vendedor não vê nem propõe preço);
   exclusão física bloqueada (retenção). O hook trilha_preco.js decide estado,
   aprovadores, versão e a aplicação do preço — o cliente nunca controla isso. */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'trilha_preco',
      type: 'base',
      listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null, // retenção — exclusão física nunca (padrão Fase 1/2)
      fields: [
        { name: 'produto_id', type: 'text', required: true },
        { name: 'produto_nome', type: 'text' },
        { name: 'preco_antigo', type: 'number', onlyInt: false },
        { name: 'preco_novo', type: 'number', onlyInt: false, required: true },
        { name: 'motivo', type: 'text', required: true },
        { name: 'excecao', type: 'bool' },
        { name: 'excecao_motivo', type: 'text' },
        {
          name: 'estado',
          type: 'select',
          values: ['aguardando_2a_aprovacao', 'vigente', 'rejeitado', 'rollback'],
          maxSelect: 1,
        },
        { name: 'aprovador1_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'aprovador1_nome', type: 'text' },
        { name: 'aprovador1_papel', type: 'text' },
        { name: 'aprovador1_em', type: 'date' },
        { name: 'aprovador2_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'aprovador2_nome', type: 'text' },
        { name: 'aprovador2_em', type: 'date' },
        { name: 'rollback_de', type: 'text' }, // id do registro vigente revertido
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_trilha_produto ON trilha_preco (produto_id)',
        'CREATE INDEX idx_trilha_estado ON trilha_preco (estado)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('trilha_preco')
    app.delete(col)
  },
)
