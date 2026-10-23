// pocketbase/migrations/0026_create_matriz_alcadas.js
// T-F2-007 (SPEC-2-004) — matriz de alçadas da Fase 2: ação → papel mínimo exigido.
// RN-2.019: ação sem linha na matriz → NEGAR POR PADRÃO (fail-closed) com pendência
// nomeada — nada é aprovado em silêncio. RN-2.017/2.018: toda ação sensível gera
// evento de auditoria completo; vendedor negado com motivo do servidor.
// Semente (decisões do champion, formulário 23/10 "Aprovar tudo como recomendado"):
//   D1–D4 da T-F2-006 — preço: gestor+admin (2ª de papel oposto, já no hook da trilha);
//   exceção: admin na 2ª aprovação (já no hook da trilha); rollback: gestor/admin.
// Leitura: gestor/admin (a matriz é governança); escrita: NINGUÉM via API (createRule/
// updateRule/deleteRule null) — a matriz só muda por migration aprovada pelo champion.
// ATENÇÃO JSVM: migrate() aceita SOMENTE o primeiro par up/down por arquivo (lição 09/10).

migrate(
  (app) => {
    const collection = new Collection({
      name: 'matriz_alcadas',
      type: 'base',
      listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: 'superficie', type: 'text', required: true, max: 30 },
        { name: 'acao', type: 'text', required: true, max: 40 },
        // papel mínimo exigido para EXECUTAR a ação (vendedor nunca tem alçada de aprovação)
        {
          name: 'papel_minimo',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['gestor', 'admin'],
        },
        // alçadas extras (ex.: 2ª aprovação de exceção = admin) — texto nomeado
        { name: 'alcada_extra', type: 'text', max: 200 },
        { name: 'fonte', type: 'text', max: 200 },
        { name: 'responsavel', type: 'text', max: 60 },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_matriz_superficie_acao ON matriz_alcadas (superficie, acao)',
      ],
    })
    app.save(collection)

    // ---- semente idempotente: alçadas já decididas pelo champion ----
    const col = app.findCollectionByNameOrId('matriz_alcadas')
    const sementes = [
      // preço (T-F2-006, D1/D2: duas aprovações sempre — gestor propõe, admin ou gestor
      // distinto aprova a 2ª; a lógica de pessoa distinta/papel oposto vive no hook da trilha)
      {
        superficie: 'preco',
        acao: 'propor_alteracao_preco',
        papel_minimo: 'gestor',
        alcada_extra: '2a aprovacao por pessoa distinta de papel oposto (D1/D2)',
        fonte: 'Decisões D1-D4 T-F2-006 (champion 20/10, formulário 23/10)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'preco',
        acao: 'aprovar_excecao_preco',
        papel_minimo: 'admin',
        alcada_extra: 'excecao proposta pelo gestor; 2a aprovacao SO admin (D3)',
        fonte: 'Decisões D1-D4 T-F2-006 (champion 20/10, formulário 23/10)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'preco',
        acao: 'rollback_preco',
        papel_minimo: 'gestor',
        alcada_extra: 'rollback por gestor/admin com motivo obrigatorio (D4)',
        fonte: 'Decisões D1-D4 T-F2-006 (champion 20/10, formulário 23/10)',
        responsavel: 'Fábio (admin)',
      },
      // catálogo (T-F2-001/002: cadastro/aprovação é gestor/admin; vendedor só consulta)
      {
        superficie: 'catalogo',
        acao: 'cadastrar_produto',
        papel_minimo: 'gestor',
        alcada_extra: 'vendedor nunca cadastra nem aprova (RLS CA-2-002/003)',
        fonte: 'SPEC-2-001; aprovado pelo champion 09/10',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'catalogo',
        acao: 'aprovar_produto',
        papel_minimo: 'gestor',
        alcada_extra: 'aprovação exige motivo >= 10 (auditoria)',
        fonte: 'SPEC-2-001; aprovado pelo champion 09/10',
        responsavel: 'Fábio (admin)',
      },
      // investimento (T-F2-005: I7 responsável = Fábio/admin; vendedor lê o próprio pedido)
      {
        superficie: 'investimento',
        acao: 'calcular_investimento',
        papel_minimo: 'gestor',
        alcada_extra: 'bloco visível só a gestor/admin (vendedor sem acesso)',
        fonte: 'Insumos I5-I7 T-F2-005; aprovado pelo champion 20/10',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'investimento',
        acao: 'aprovar_investimento',
        papel_minimo: 'admin',
        alcada_extra: 'estado aprovado exige alçada máxima (fail-closed até decisão do champion)',
        fonte: 'SPEC-2-004 RN-2.019 (fail-closed); formulário 23/10',
        responsavel: 'Fábio (admin)',
      },
    ]
    for (const s of sementes) {
      try {
        app.findRecordsByFilter(
          'matriz_alcadas',
          "superficie = '" + s.superficie + "' && acao = '" + s.acao + "'",
          '',
          1,
          0,
        )
        continue // já semeada — idempotente
      } catch (_) {}
      const rec = new Record(col)
      rec.set('superficie', s.superficie)
      rec.set('acao', s.acao)
      rec.set('papel_minimo', s.papel_minimo)
      rec.set('alcada_extra', s.alcada_extra)
      rec.set('fonte', s.fonte)
      rec.set('responsavel', s.responsavel)
      app.save(rec)
    }
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('matriz_alcadas')
      app.delete(col)
    } catch (_) {}
  },
)
