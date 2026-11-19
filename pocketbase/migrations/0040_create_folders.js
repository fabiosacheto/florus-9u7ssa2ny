// 0040_create_folders.js
// T-F3-005 — Folder montado a partir dos blocos de conteúdo aprovado (SPEC-3-003).
//
// POR QUE ESTA COLEÇÃO EXISTE
// O folder era documento avulso: sem versão, sem fonte, sem aprovação registrada. Alegações e
// produtos podiam divergir do catálogo aprovado e ninguém sabia qual folder o cliente recebeu.
// Aqui o folder passa a ser um REGISTRO: montado a partir dos blocos `aprovado` de tipo `folder`
// e dos produtos vigentes do catálogo, com versão, trilha e recibo de rollback.
//
// ESTADO ATUAL DO CONTEÚDO (18/11/2026) — importante para quem ler isto depois:
// os 5 blocos de folder (FOLD-0001…0005: capa, linhas, produtos_destaque, alegacoes, contato)
// existem em `rascunho` e VAZIOS. Por isso um folder montado HOJE nasce `rascunho` com as 5
// pendências nomeadas e **não** pode ser aprovado nem enviado. Isso é o comportamento correto
// (CA-3-013: nada entra em silêncio) — não é falha de montagem.
//
// SEMÂNTICA DOS ESTADOS
//   rascunho  → montado (ou editado); pendências abertas ou revisão pendente
//   revisada  → aprovado por gestor/admin com ator, data, motivo e versão; é o que a SPEC-3-004
//               (envio) pode consumir
//   substituida → versão anterior preservada depois de uma edição ou de um rollback
// Nada é apagado: deleteRule null.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'folders',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(estado = 'revisada' && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(estado = 'revisada' && @request.auth.role = 'vendedor')",
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null, // retenção: folder nunca é apagado
      fields: [
        // Identificador legível do folder: FOLD-<ano>-<sequência> (ex.: FOLD-2026-0001).
        // Gerado no servidor, nunca pelo cliente.
        { name: 'folder_id', type: 'text', required: true, max: 40 },
        { name: 'titulo', type: 'text', required: false, max: 200 },
        {
          name: 'estado',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['rascunho', 'revisada', 'substituida'],
        },
        { name: 'versao', type: 'number', required: false, onlyInt: true },
        // Linhagem: a versão da qual esta nasceu (vazio na primeira).
        { name: 'folder_origem', type: 'text', required: false, max: 40 },
        { name: 'versao_anterior', type: 'text', required: false, max: 40 },
        { name: 'substituido_por', type: 'text', required: false, max: 40 },
        // Recibo do rollback: qual versão foi restaurada e por quem/por quê.
        { name: 'rollback_de', type: 'text', required: false, max: 40 },

        // ---- conteúdo congelado no momento da montagem (snapshot) ----
        // Lista de blocos: { bloco, conteudo_id, versao, titulo, corpo, fonte, vigencia_fim }
        { name: 'blocos', type: 'json', required: false, maxSize: 0 },
        // Produtos e linhas derivados do catálogo aprovado no momento da montagem.
        { name: 'linhas', type: 'json', required: false, maxSize: 0 },
        { name: 'produtos', type: 'json', required: false, maxSize: 0 },
        // Pendências nomeadas: [{ codigo, rotulo, bloqueia_aprovacao, dono }]
        { name: 'pendencias', type: 'json', required: false, maxSize: 0 },
        // O que NÃO entrou, com o motivo — para ninguém achar que entrou em silêncio.
        { name: 'conteudo_recusado', type: 'json', required: false, maxSize: 0 },

        // ---- revisão / aprovação ----
        { name: 'revisado_por', type: 'text', required: false, max: 120 },
        { name: 'revisado_em', type: 'date', required: false },
        { name: 'motivo', type: 'text', required: false, max: 500 },

        { name: 'observacoes', type: 'text', required: false, max: 2000 },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(collection)

    // folder_id é único: é o que o envio (SPEC-3-004) e o rollback referenciam.
    const col = app.findCollectionByNameOrId('folders')
    col.addIndex('idx_folders_folder_id', true, 'folder_id', '')
    col.addIndex('idx_folders_estado', false, 'estado', '')
    col.addIndex('idx_folders_origem', false, 'folder_origem', '')
    app.save(col)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('folders'))
  },
)
