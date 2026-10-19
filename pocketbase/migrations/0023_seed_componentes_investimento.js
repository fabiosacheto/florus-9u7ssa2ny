/* T-F2-005 — Semente dos componentes de investimento (I5 do champion, 19/10/2026).
   Serviços adicionais da Tabela jan-2025 (pasta Serviços de Acabamento):
   Lacre 0,60 · Montagem de caixa 2,50 · Rotulagem 0,60 · Celofane 1,00 (R$/un).
   Formulação e Anvisa NÃO são semeadas: formulação vem do custo da Cotação (fórmula
   travada) e Anvisa vem da linha do catálogo — ambos são "incluído" por regra.
   Idempotente: só insere se o componente_id não existir.
   LIÇÃO (AP-2026-10-09-1345): migrate() aceita SOMENTE o primeiro par up/down por
   arquivo — semente em migration própria. */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('componentes_investimento')
    const existentes = new Set()
    try {
      for (const r of $app.findRecordsByFilter('componentes_investimento', '', '', 500, 0)) {
        existentes.add(r.getString('componente_id'))
      }
    } catch (err) {
      console.error('semente componentes: falha ao ler existentes', err)
    }
    const sementes = [
      { id: 'lacre', nome: 'Lacre', valor: 0.6, fonte: 'Tabela jan-2025 — Serviços de Acabamento' },
      {
        id: 'montagem_caixa',
        nome: 'Montagem de caixa',
        valor: 2.5,
        fonte: 'Tabela jan-2025 — Serviços de Acabamento',
      },
      {
        id: 'rotulagem',
        nome: 'Rotulagem',
        valor: 0.6,
        fonte: 'Tabela jan-2025 — Serviços de Acabamento',
      },
      {
        id: 'celofane',
        nome: 'Celofane',
        valor: 1.0,
        fonte: 'Tabela jan-2025 — Serviços de Acabamento',
      },
    ]
    let criados = 0
    for (const s of sementes) {
      if (existentes.has(s.id)) continue
      const rec = new Record(col)
      rec.set('componente_id', s.id)
      rec.set('nome', s.nome)
      rec.set('regra', 'por_unidade')
      rec.set('valor', s.valor)
      rec.set('formula', '')
      rec.set('fonte', s.fonte)
      rec.set('vigencia_fim', '2026-12-31 00:00:00.000Z') // padrão I4 (T-F2-002), editável
      rec.set('ativo', true)
      rec.set('pendencias', '[]')
      rec.set('responsavel_nome', 'Fábio (semente T-F2-005)')
      rec.set('versao', 1)
      app.save(rec)
      criados += 1
    }
    console.log('semente componentes_investimento: criados', criados)
  },
  (app) => {
    // down: remove apenas os 4 componentes semeados (idempotente)
    for (const id of ['lacre', 'montagem_caixa', 'rotulagem', 'celofane']) {
      try {
        const recs = $app.findRecordsByFilter(
          'componentes_investimento',
          "componente_id = '" + id + "'",
          '',
          1,
          0,
        )
        for (const r of recs) app.delete(r)
      } catch (err) {
        console.error('down semente componentes:', err)
      }
    }
  },
)
