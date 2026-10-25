// pocketbase/migrations/0031_trilha_substituido.js
// T-F2-008 (CA-2-022) — zero vigentes duplicadas na trilha de preço: o vigente anterior
// vira 'substituido' apontando para o novo (trilha íntegra, histórico preservado).
// Adiciona o estado 'substituido' ao select e o campo substituido_por (texto).

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('trilha_preco')
    // 1) estado: adicionar 'substituido' aos valores do select
    const estadoField = col.fields.getByName('estado')
    if (estadoField && estadoField.values.indexOf('substituido') < 0) {
      estadoField.values = estadoField.values.concat(['substituido'])
    }
    // 2) campo substituido_por (texto, opcional)
    if (!col.fields.getByName('substituido_por')) {
      col.fields.add(new TextField({ name: 'substituido_por', max: 0, min: 0, required: false }))
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('trilha_preco')
    const estadoField = col.fields.getByName('estado')
    if (estadoField) {
      estadoField.values = estadoField.values.filter(function (v) {
        return v !== 'substituido'
      })
    }
    app.save(col)
  },
)
