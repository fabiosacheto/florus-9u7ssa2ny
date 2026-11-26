// 0051_aceite_destino_pais.js
// T-F4-003 — o país de destino da amostra precisa existir no ACEITE.
//
// DEFEITO (27/11, o TDD pegou): o hook lia `destino_pais` do registro do aceite para decidir se
// a amostra é internacional (frete à parte), mas esse campo NÃO existia na coleção — chegava
// vazio e TODA amostra era tratada como Brasil, inclusive a do cliente na Argentina.
//
// Regra do champion: R$ 300 vale para destinatário no Brasil; fora do Brasil o frete é à parte,
// calculado pelo endereço e pela empresa de remessa. O sistema registra, não calcula.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('amostras_aceite')
    if (!col.fields.getByName('destino_pais')) {
      col.fields.add(new TextField({ name: 'destino_pais', max: 60 }))
    }
    if (!col.fields.getByName('internacional')) {
      col.fields.add(new BoolField({ name: 'internacional' }))
    }
    app.save(col)
    console.log('0051: campos de destino criados no aceite')
  },
  (app) => {
    const col = app.findCollectionByNameOrId('amostras_aceite')
    for (const c of ['destino_pais', 'internacional']) {
      try {
        col.fields.removeByName(c)
      } catch (_) {}
    }
    app.save(col)
  },
)
