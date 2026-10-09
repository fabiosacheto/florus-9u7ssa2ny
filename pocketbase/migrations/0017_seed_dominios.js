/// <reference path="../pb_data/types.d.ts" />
// T-F2-001 — Semente das listas governadas (dominios): 10 linhas da tabela jan-2025
// + 4 fontes padrão Florus. Migration 0016 criou a coleção; a semente ficou num
// SEGUNDO bloco migrate() do mesmo arquivo e não executou (goja registra só o
// primeiro par up/down por arquivo) — corrigido aqui como migration própria.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('dominios')
    const linhas = [
      'Capilar',
      'Facial',
      'Corporal',
      'Perfumaria',
      'Barba',
      'Bucal',
      'Íntimo',
      'Desodorante',
      'Solar',
      'Outros',
    ]
    const fontes = [
      'Tabela jan-2025 (Excel controlado)',
      'Catálogo do cliente',
      'Cotação anterior da Florus',
      'Outra (especificar)',
    ]
    let ordem = 1
    for (const valor of linhas) {
      try {
        app.findFirstRecordByData('dominios', 'valor', valor)
      } catch (_) {
        const r = new Record(col)
        r.set('tipo', 'linha')
        r.set('valor', valor)
        r.set('ativo', true)
        r.set('ordem', ordem)
        r.set('responsavel_nome', 'semente (tabela jan-2025)')
        app.save(r)
      }
      ordem++
    }
    for (const valor of fontes) {
      try {
        app.findFirstRecordByData('dominios', 'valor', valor)
      } catch (_) {
        const r = new Record(col)
        r.set('tipo', 'fonte')
        r.set('valor', valor)
        r.set('ativo', true)
        r.set('ordem', ordem)
        r.set('responsavel_nome', 'semente (padrão Florus)')
        app.save(r)
      }
      ordem++
    }
  },
  (app) => {
    try {
      const seeds = app.findRecordsByFilter('dominios', "responsavel_nome ~ 'semente'", '', 100, 0)
      for (const s of seeds) app.delete(s)
    } catch (_) {}
  },
)
