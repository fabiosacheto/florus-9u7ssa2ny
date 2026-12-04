// 0058_carimbos_handoff.js
// T-F4-005 — carimbos `created`/`updated` nas coleções de encaminhamento.
//
// POR QUE ESTA MIGRATION EXISTE: na T-F4-003 a falta desses carimbos derrubava qualquer `sort` e um
// `catch` vazio escondia o erro como "lista vazia". Aqui a coleção `handoffs` foi criada na 0056 sem
// eles, e a leitura por `-created` falhou em produção de ensaio com "invalid sort field created".
// A correção de fundo é esta: as coleções passam a ter os carimbos.
//
// Idempotente: só adiciona o que falta.

migrate(
  (app) => {
    const alvos = ['handoffs', 'areas_handoff']
    for (const nome of alvos) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (_) {
        continue
      }
      let mudou = false
      if (!col.fields.getByName('created')) {
        col.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
        mudou = true
      }
      if (!col.fields.getByName('updated')) {
        col.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
        mudou = true
      }
      if (mudou) {
        app.save(col)
        console.log('0058: carimbos created/updated adicionados em ' + nome)
      }
    }
  },
  (app) => {
    // reversão: os carimbos saem das duas coleções
    for (const nome of ['handoffs', 'areas_handoff']) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (_) {
        continue
      }
      try {
        col.fields.removeByName('created')
      } catch (_) {}
      try {
        col.fields.removeByName('updated')
      } catch (_) {}
      app.save(col)
    }
  },
)
