// pocketbase/migrations/0011_fix_auditoria_fields.js
// Correção: a migration 0010 criou a coleção `auditoria` mas os campos declarados
// com construtores tipados (new TextField etc.) não persistiram — a coleção ficou
// só com o id. Esta migration recria os campos com objetos planos (formato do
// guia oficial) e garante created/updated (obrigatórios em coleções base).
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('auditoria')

    const campos = [
      { name: 'event_id', type: 'text', required: true, max: 60 },
      { name: 'ator_id', type: 'text', max: 30 },
      { name: 'ator_nome', type: 'text', max: 200 },
      { name: 'ator_papel', type: 'text', max: 30 },
      { name: 'acao', type: 'text', max: 30 },
      { name: 'pedido_id_ref', type: 'text', max: 30 },
      { name: 'campo', type: 'text', max: 60 },
      { name: 'antes', type: 'text', max: 2000 },
      { name: 'depois', type: 'text', max: 2000 },
      { name: 'motivo', type: 'text', max: 500 },
      { name: 'versao', type: 'number' },
      { name: 'resultado', type: 'text', max: 20 },
      { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
    ]

    for (const f of campos) {
      if (!col.fields.getByName(f.name)) {
        col.fields.add(f)
      }
    }

    if (!col.indexes || !col.indexes.includes('idx_auditoria_event_id')) {
      col.indexes = ['CREATE UNIQUE INDEX idx_auditoria_event_id ON auditoria (event_id)']
    }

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
