// pocketbase/migrations/0005_add_pipe_fields.js
// Campos operacionais da pipe local e do contrato de integração com o CRM.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    const addText = (name) => {
      if (!col.fields.getByName(name)) col.fields.add(new TextField({ name }))
    }
    const addSelect = (name, values) => {
      if (!col.fields.getByName(name)) col.fields.add(new SelectField({ name, values }))
    }
    const addJson = (name) => {
      if (!col.fields.getByName(name)) col.fields.add(new JSONField({ name }))
    }

    addText('equipe')
    addText('responsavel_id')
    addText('responsavel_nome')
    addSelect('prioridade', ['baixa', 'normal', 'alta', 'urgente'])
    addText('proxima_acao')
    addText('data_sla')
    addSelect('integracao_status', ['nao_enviado', 'pendente', 'sincronizado', 'erro'])
    addText('integracao_external_id')
    addJson('tags')
    addJson('condicoes')
    addJson('eventos_integracao')

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    for (const name of [
      'equipe',
      'responsavel_id',
      'responsavel_nome',
      'prioridade',
      'proxima_acao',
      'data_sla',
      'integracao_status',
      'integracao_external_id',
      'tags',
      'condicoes',
      'eventos_integracao',
    ]) {
      try {
        col.fields.removeByName(name)
      } catch (_) {}
    }
    app.save(col)
  },
)
