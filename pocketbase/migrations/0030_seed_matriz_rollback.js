// pocketbase/migrations/0030_seed_matriz_rollback.js
// T-F2-008 (SPEC-2-004) — alçadas de rollback transversal (CA-2-022).
// Padrão da matriz: só muda por migration aprovada pelo champion (escrita NINGUÉM via API).
// Decisão do champion (23/10, "Sim" = plano como recomendado): rollback de composição,
// investimento e produtos por GESTOR (D4 da T-F2-006: rollback por gestor/admin com motivo).
// Idempotente: só insere se a linha (superficie, acao) não existir.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('matriz_alcadas')
    const sementes = [
      {
        superficie: 'catalogo',
        acao: 'rollback_produto',
        papel_minimo: 'gestor',
        alcada_extra: 'rollback de versão do produto restaura a versão anterior (CA-2-022)',
        fonte: 'SPEC-2-004 RN-2.020; champion 23/10 (T-F2-008)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'investimento',
        acao: 'rollback_investimento',
        papel_minimo: 'gestor',
        alcada_extra: 'rollback restaura o estado anterior do cálculo com recibo (CA-2-022)',
        fonte: 'SPEC-2-004 RN-2.020; champion 23/10 (T-F2-008)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'composicao',
        acao: 'rollback_composicao',
        papel_minimo: 'gestor',
        alcada_extra: 'rollback reverte a exceção de mínimo e recalcula com recibo (CA-2-022)',
        fonte: 'SPEC-2-004 RN-2.020; champion 23/10 (T-F2-008)',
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
    const acoes = ['rollback_produto', 'rollback_investimento', 'rollback_composicao']
    for (const a of acoes) {
      try {
        const rows = app.findRecordsByFilter('matriz_alcadas', "acao = '" + a + "'", '', 10, 0)
        for (const r of rows) app.delete(r)
      } catch (_) {}
    }
  },
)
