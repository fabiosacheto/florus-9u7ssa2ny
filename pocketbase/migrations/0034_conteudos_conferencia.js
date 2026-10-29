/// <reference path="../pb_data/types.d.ts" />
// T-F3-002 — Migração do conteúdo piloto com conferência item a item (SPEC-3-001, onda 2).
// Autorização do champion: 2026-10-29 ("Sim, mas tenha atenção nos alertas para o cliente
// (células destacadas em verde) e nas etapas da entrega do projeto. Note também que o cliente
// deve retornar a proposta assinada, com destaque para as amostras que ele aprovou.")
//
// O que esta migration faz:
//  1. Acrescenta à coleção `conteudos` os campos de CONFERÊNCIA (CA-3-004/CA-3-006):
//     `conferencia` (estado da conferência contra a fonte), `fonte_ref` (onde o texto está na
//     fonte: seção/página), `conferido_por`/`conferido_em` (quem conferiu e quando),
//     `divergencias` (lista nomeada de divergências) e `exige_assinatura` (bloco que o cliente
//     precisa assinar no retorno da proposta).
//  2. Semeia os 2 blocos novos que o champion pediu em 29/10:
//     `materias_primas` (o que cada produto tem de matérias-primas e o que elas fazem) e
//     `procedimentos` (procedimentos que podem ser feitos com os produtos).
//     Ambos nascem PENDENTES: não existe fonte no sistema para eles (o catálogo tem nome,
//     preço e lote, não tem composição) — nada é inventado.
// Idempotente: campo que já existe não é recriado; bloco de mesmo tipo+bloco não é duplicado.
migrate(
  (app) => {
    // ---------- 1. campos de conferência ----------
    const col = app.findCollectionByNameOrId('conteudos')
    const existentes = {}
    for (const f of col.fields) existentes[f.name] = true

    if (!existentes['conferencia']) {
      col.fields.add(
        new SelectField({
          name: 'conferencia',
          maxSelect: 1,
          values: ['nao_conferido', 'conferido', 'divergente'],
        }),
      )
    }
    if (!existentes['fonte_ref']) {
      col.fields.add(new TextField({ name: 'fonte_ref', max: 200 }))
    }
    if (!existentes['conferido_por']) {
      col.fields.add(new TextField({ name: 'conferido_por' }))
    }
    if (!existentes['conferido_em']) {
      col.fields.add(new DateField({ name: 'conferido_em' }))
    }
    if (!existentes['divergencias']) {
      col.fields.add(new JSONField({ name: 'divergencias' }))
    }
    if (!existentes['exige_assinatura']) {
      col.fields.add(new BoolField({ name: 'exige_assinatura' }))
    }
    app.save(col)

    // ---------- 2. blocos novos (nascem pendentes, sem texto) ----------
    const colAtual = app.findCollectionByNameOrId('conteudos')
    const VIGENCIA = '2026-12-31 00:00:00.000Z'
    const novos = [
      {
        tipo: 'proposta',
        bloco: 'materias_primas',
        titulo: 'Matérias-primas e o que fazem',
        ordem: 7,
      },
      {
        tipo: 'proposta',
        bloco: 'procedimentos',
        titulo: 'Procedimentos de uso',
        ordem: 8,
      },
    ]
    for (const b of novos) {
      let jaExiste = []
      try {
        jaExiste = app.findRecordsByFilter(
          'conteudos',
          "tipo = '" + b.tipo + "' && bloco = '" + b.bloco + "'",
          '',
          1,
          0,
        )
      } catch (err) {
        jaExiste = []
      }
      if (jaExiste.length > 0) continue

      let maxSeq = 0
      const prefixo = 'PROP-'
      const todos = app.findRecordsByFilter('conteudos', "tipo = 'proposta'", '', 500, 0)
      for (const t of todos) {
        const s = t.getString('conteudo_id')
        if (s.indexOf(prefixo) === 0) {
          const n = parseInt(s.slice(prefixo.length), 10)
          if (!isNaN(n) && n > maxSeq) maxSeq = n
        }
      }
      const rec = new Record(colAtual)
      rec.set('conteudo_id', prefixo + String(maxSeq + 1).padStart(4, '0'))
      rec.set('tipo', b.tipo)
      rec.set('bloco', b.bloco)
      rec.set('titulo', b.titulo)
      rec.set('corpo', '')
      rec.set('fonte', '')
      rec.set('vigencia_fim', VIGENCIA)
      rec.set('status', 'rascunho')
      rec.set('conferencia', 'nao_conferido')
      rec.set('pendencias', JSON.stringify(['campo_minimo_ausente:corpo', 'fonte_nao_declarada']))
      rec.set('versao', 1)
      rec.set('ordem', b.ordem)
      rec.set('responsavel_nome', 'estrutura T-F3-002 (champion 2026-10-29)')
      app.save(rec)
    }
  },
  (app) => {
    const col = app.findCollectionByNameOrId('conteudos')
    for (const nome of [
      'conferencia',
      'fonte_ref',
      'conferido_por',
      'conferido_em',
      'divergencias',
      'exige_assinatura',
    ]) {
      const campo = col.fields.getByName(nome)
      if (campo) col.fields.removeById(campo.id)
    }
    app.save(col)
    try {
      const seeds = app.findRecordsByFilter(
        'conteudos',
        "responsavel_nome = 'estrutura T-F3-002 (champion 2026-10-29)'",
        '',
        10,
        0,
      )
      for (const s of seeds) app.delete(s)
    } catch (_) {}
  },
)
