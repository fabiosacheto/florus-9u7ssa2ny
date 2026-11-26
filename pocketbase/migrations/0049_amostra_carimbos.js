// 0049_amostra_carimbos.js
// T-F4-003 — CORREÇÃO DE RAIZ (achada em 27/11 executando o TDD).
//
// O PROBLEMA: as três coleções criadas na 0048 (`amostras_aceite`, `cobrancas`, `config_cobranca`)
// foram declaradas com `new Collection({ fields: [...] })` e **sem** os campos de carimbo
// `created`/`updated`. Efeito real, que derrubou 10 provas:
//   • `$app.findRecordsByFilter('amostras_aceite', filtro, '-rodada,-created', ...)` LANÇAVA
//     `invalid sort field "created"`;
//   • o `catch` do hook devolvia lista vazia, então a rodada ficava sempre em 1;
//   • o segundo registro da mesma amostra batia no índice único e o vendedor NÃO conseguia
//     registrar a reposição depois de uma recusa — exatamente o caso que o champion descreveu.
//
// Este é o mesmo tipo de defeito que já apareceu na Fase 3: **erro de leitura escondido pelo
// catch vazio parece ausência de dado**. Aqui ele custou 3 ciclos de correção. A lição ficou
// registrada no relatório: todo `catch` de leitura tem de poder dizer que falhou.
//
// O QUE ESTA MIGRATION FAZ: acrescenta `created` e `updated` (autodate) nas três coleções e
// devolve o carimbo aos registros já existentes — nada é apagado.

migrate(
  (app) => {
    const alvos = ['amostras_aceite', 'cobrancas', 'config_cobranca']
    for (const nome of alvos) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (_) {
        col = null
      }
      if (!col) continue
      if (!col.fields.getByName('created')) {
        col.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
      }
      if (!col.fields.getByName('updated')) {
        col.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
      }
      app.save(col)
      console.log('0049: carimbos criados em ' + nome)
    }
  },
  (app) => {
    for (const nome of ['amostras_aceite', 'cobrancas', 'config_cobranca']) {
      let col = null
      try {
        col = app.findCollectionByNameOrId(nome)
      } catch (_) {
        col = null
      }
      if (!col) continue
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
