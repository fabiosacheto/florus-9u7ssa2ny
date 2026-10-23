// pocketbase/migrations/0028_seed_matriz_alcadas.js
// T-F2-007 — semente da matriz de alçadas (correção da 0026: o findRecordsByFilter do up
// engoliu o erro e a semente nunca rodou — matriz vazia, tudo caía no fail-closed).
// Idempotente: só insere se a linha (superficie, acao) não existir.
// Decisões do champion (formulário 23/10 "Aprovar tudo como recomendado"): D1–D4 da
// T-F2-006 + cadastro/aprovação do catálogo (SPEC-2-001) + cálculo de investimento (I7).

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('matriz_alcadas')
    const sementes = [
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
      const existentes = app.findRecordsByFilter(
        'matriz_alcadas',
        "superficie = '" + s.superficie + "' && acao = '" + s.acao + "'",
        '',
        1,
        0,
      )
      if (existentes.length > 0) continue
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
    // down: remove apenas as linhas semeadas por esta migration
    const acoes = [
      'propor_alteracao_preco',
      'aprovar_excecao_preco',
      'rollback_preco',
      'cadastrar_produto',
      'aprovar_produto',
      'calcular_investimento',
      'aprovar_investimento',
    ]
    for (const a of acoes) {
      try {
        const rows = app.findRecordsByFilter('matriz_alcadas', "acao = '" + a + "'", '', 50, 0)
        for (const r of rows) app.delete(r)
      } catch (_) {}
    }
  },
)
