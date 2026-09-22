// pocketbase/migrations/0011_fix_auditoria_fields.js
// Correção: a migration 0010 criou a coleção `auditoria` mas os campos declarados
// com construtores tipados não persistiram — a coleção ficou só com o id.
// Esta migration recria os campos com CONSTRUTORES TIPADOS (formato exigido pelo
// col.fields.add) e garante created/updated (obrigatórios em coleções base).
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('auditoria')

    if (!col.fields.getByName('event_id')) {
      col.fields.add(new TextField({ name: 'event_id', type: 'text', required: true, max: 60 }))
    }
    if (!col.fields.getByName('ator_id')) {
      col.fields.add(new TextField({ name: 'ator_id', type: 'text', max: 30 }))
    }
    if (!col.fields.getByName('ator_nome')) {
      col.fields.add(new TextField({ name: 'ator_nome', type: 'text', max: 200 }))
    }
    if (!col.fields.getByName('ator_papel')) {
      col.fields.add(new TextField({ name: 'ator_papel', type: 'text', max: 30 }))
    }
    if (!col.fields.getByName('acao')) {
      col.fields.add(new TextField({ name: 'acao', type: 'text', max: 30 }))
    }
    if (!col.fields.getByName('pedido_id_ref')) {
      col.fields.add(new TextField({ name: 'pedido_id_ref', type: 'text', max: 30 }))
    }
    if (!col.fields.getByName('campo')) {
      col.fields.add(new TextField({ name: 'campo', type: 'text', max: 60 }))
    }
    if (!col.fields.getByName('antes')) {
      col.fields.add(new TextField({ name: 'antes', type: 'text', max: 2000 }))
    }
    if (!col.fields.getByName('depois')) {
      col.fields.add(new TextField({ name: 'depois', type: 'text', max: 2000 }))
    }
    if (!col.fields.getByName('motivo')) {
      col.fields.add(new TextField({ name: 'motivo', type: 'text', max: 500 }))
    }
    if (!col.fields.getByName('versao')) {
      col.fields.add(new NumberField({ name: 'versao', type: 'number' }))
    }
    if (!col.fields.getByName('resultado')) {
      col.fields.add(new TextField({ name: 'resultado', type: 'text', max: 20 }))
    }
    if (!col.fields.getByName('created')) {
      col.fields.add(new AutodateField({ name: 'created', type: 'autodate', onCreate: true }))
    }
    if (!col.fields.getByName('updated')) {
      col.fields.add(
        new AutodateField({ name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }),
      )
    }

    col.indexes = ['CREATE UNIQUE INDEX idx_auditoria_event_id ON auditoria (event_id)']

    app.save(col)
  },
  (app) => {
    // Down: remove os campos adicionados (mantém a coleção)
    const col = app.findCollectionByNameOrId('auditoria')
    for (const nome of [
      'event_id',
      'ator_id',
      'ator_nome',
      'ator_papel',
      'acao',
      'pedido_id_ref',
      'campo',
      'antes',
      'depois',
      'motivo',
      'versao',
      'resultado',
    ]) {
      try {
        col.fields.removeByName(nome)
      } catch (_) {}
    }
    app.save(col)
  },
)
