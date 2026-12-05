// 0063_users_areas_configuravel.js
// T-F4-006 — A ÁREA DA PESSOA PRECISA ACEITAR A ÁREA QUE EXISTE.
//
// DEFEITO ENCONTRADO NO TDD DE 05/12/2026: `areas_handoff` é uma LISTA CONFIGURÁVEL (o champion
// disse "todas as áreas ... etc."), mas `users.areas` nasceu como `select` com as 10 semeadas.
// Resultado: uma área nova entra em `areas_handoff` e NINGUÉM pode ser dela — e a prova de
// permissão da área vira impossível. A lista configurável de um lado e fechada do outro não é
// lista configurável.
//
// O QUE MUDA: `users.areas` passa de `select` para `text`. As regras de RLS que comparam
// (`@request.auth.areas = area`, `area ?= @request.auth.areas`) continuam valendo em texto.
// Os valores existentes são lidos antes e reescritos depois — nenhuma pessoa perde a área.

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const campo = users.fields.getByName('areas')
    if (!campo) {
      users.fields.add(new TextField({ name: 'areas', required: false, max: 60 }))
      app.save(users)
      console.log('0063: users.areas criado como texto')
      return
    }
    if (campo.type && campo.type() === 'text') {
      console.log('0063: users.areas já é texto — nada a fazer')
      return
    }

    // guarda os valores atuais antes de trocar o tipo
    const guardados = {}
    try {
      for (const u of app.findAllRecords('users')) {
        const v = u.getString('areas')
        if (v) guardados[u.id] = v
      }
    } catch (err) {
      console.error('0063: não consegui ler as áreas atuais: ' + String(err))
    }

    users.fields.removeByName('areas')
    users.fields.add(new TextField({ name: 'areas', required: false, max: 60 }))
    app.save(users)

    let restaurados = 0
    for (const id in guardados) {
      try {
        const u = app.findRecordById('users', id)
        u.set('areas', guardados[id])
        app.save(u)
        restaurados++
      } catch (err) {
        console.error('0063: não consegui restaurar a área de ' + id + ': ' + String(err))
      }
    }
    console.log('0063: users.areas agora é texto; ' + restaurados + ' pessoa(s) restaurada(s)')
  },
  (app) => {
    try {
      const users = app.findCollectionByNameOrId('users')
      const campo = users.fields.getByName('areas')
      if (!campo) return
      const guardados = {}
      try {
        for (const u of app.findAllRecords('users')) {
          const v = u.getString('areas')
          if (v) guardados[u.id] = v
        }
      } catch (_) {}
      users.fields.removeByName('areas')
      users.fields.add(
        new SelectField({
          name: 'areas',
          values: [
            'vendas',
            'financeiro',
            'regulatorio',
            'pd_laboratorio',
            'area_tecnica',
            'pcp',
            'producao',
            'envase',
            'compras_estoque',
            'logistica',
          ],
          maxSelect: 1,
          required: false,
        }),
      )
      app.save(users)
      for (const id in guardados) {
        try {
          const u = app.findRecordById('users', id)
          u.set('areas', guardados[id])
          app.save(u)
        } catch (_) {}
      }
    } catch (_) {}
  },
)
