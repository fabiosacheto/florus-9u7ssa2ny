// 0061_handoff_atraso.js
// T-F4-006 (SPEC-4-003, onda 6) — ATRASO, ESCALONAMENTO, TIMEOUT E REABERTURA DO ENCAMINHAMENTO.
//
// AS RESPOSTAS DO CHAMPION (05/12/2026, no formulário da task):
//   1. para quem escala:            "Gestor + dono da área"
//   2. depois de quantos dias:      "1"  (um dia após o prazo)
//   3. dias até expirar:            "3"  (três dias após o prazo, sem resposta)
//   4. prazo por área:              "Sim, um prazo único por enquanto"  -> 5 dias nas 10 áreas
//   5. quem reabre:                 "Gestor/admin e o dono da área"
//
// O QUE ESTA MIGRATION CRIA
//   - `handoffs.estado` ganha `expirado` (timeout).
//   - `handoffs`: carimbos do atraso — escalado_em, escalado_para, motivo_escalonamento,
//     escalonamentos, expira_em, expirado_em, reaberto_em, reaberto_por, motivo_reabertura.
//   - `config_handoff`: os parâmetros acima, configuráveis e com troca auditada — não são números
//     cravados no código (a lição do SLA do follow-up, T-F4-001).
//   - `auditoria.handoff_id_ref`: para filtrar a Trilha de UM encaminhamento (reabertura com
//     trilha é critério de aceite, não enfeite).
//   - 3 alçadas novas (fail-closed): escalar_handoff, reabrir_handoff, configurar_handoff.
//   - `areas_handoff.prazo_padrao_dias` = 5 nas 10 áreas (prazo único, decisão dele).
//
// O ÍNDICE PRECISA NASCER DE NOVO: `idx_handoff_ativo_por_area` é único só entre os estados
// diferentes de 'recusado'. Com o estado novo `expirado`, um encaminhamento expirado bloquearia o
// reenvio daquela área para sempre. O índice passa a excluir `recusado` E `expirado`.
//
// O QUE ELA NÃO FAZ: não inventa o fluxo interno de nenhuma área (RN-4.015) e não cria
// responsável — sem dono, a área continua pendência nomeada.

migrate(
  (app) => {
    // ---------------------------------------------------------------- handoffs: estado + carimbos
    const handoffs = app.findCollectionByNameOrId('handoffs')

    const estado = handoffs.fields.getByName('estado')
    if (estado && estado.values && estado.values.indexOf('expirado') < 0) {
      estado.values = ['enviado', 'aceito', 'recusado', 'concluido', 'expirado']
    }

    const datas = ['escalado_em', 'expira_em', 'expirado_em', 'reaberto_em']
    for (const nome of datas) {
      if (!handoffs.fields.getByName(nome)) {
        handoffs.fields.add(new DateField({ name: nome, required: false }))
      }
    }
    const textos = [
      ['escalado_para', 300],
      ['motivo_escalonamento', 1000],
      ['reaberto_por', 200],
      ['motivo_reabertura', 2000],
    ]
    for (const par of textos) {
      if (!handoffs.fields.getByName(par[0])) {
        handoffs.fields.add(new TextField({ name: par[0], required: false, max: par[1] }))
      }
    }
    if (!handoffs.fields.getByName('escalonamentos')) {
      handoffs.fields.add(
        new NumberField({ name: 'escalonamentos', required: false, min: 0, onlyInt: true }),
      )
    }

    // índice: recusado E expirado não ocupam a vaga da área
    const restantes = []
    for (const sql of handoffs.indexes) {
      if (sql.indexOf('idx_handoff_ativo_por_area') >= 0) continue
      restantes.push(sql)
    }
    restantes.push(
      "CREATE UNIQUE INDEX idx_handoff_ativo_por_area ON handoffs (pedido_id, area) WHERE estado NOT IN ('recusado', 'expirado')",
    )
    handoffs.indexes = restantes
    app.save(handoffs)

    // ---------------------------------------------------------------- config_handoff
    if (!app.hasTable('config_handoff')) {
      const cfg = new Collection({
        name: 'config_handoff',
        type: 'base',
        listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
        viewRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: 'chave', type: 'text', required: true, max: 40 },
          { name: 'prazo_padrao_dias', type: 'number', required: false, min: 1, onlyInt: true },
          { name: 'escalar_apos_dias', type: 'number', required: false, min: 0, onlyInt: true },
          { name: 'expirar_apos_dias', type: 'number', required: false, min: 1, onlyInt: true },
          {
            name: 'escalar_para',
            type: 'select',
            required: false,
            maxSelect: 1,
            values: ['gestor', 'gestor_dono', 'dono'],
          },
          {
            name: 'quem_reabre',
            type: 'select',
            required: false,
            maxSelect: 1,
            values: ['gestor', 'gestor_area', 'area'],
          },
          { name: 'atualizado_por', type: 'text', required: false, max: 200 },
          { name: 'atualizado_em', type: 'date', required: false },
          { name: 'motivo', type: 'text', required: false, max: 1000 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: ['CREATE UNIQUE INDEX idx_config_handoff_chave ON config_handoff (chave)'],
      })
      app.save(cfg)
    }

    // semeia a configuração com as respostas dele
    try {
      let atual = null
      try {
        atual = app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
      } catch (_) {
        atual = null
      }
      if (!atual) {
        const col = app.findCollectionByNameOrId('config_handoff')
        const r = new Record(col)
        r.set('chave', 'handoff')
        r.set('prazo_padrao_dias', 5)
        r.set('escalar_apos_dias', 1)
        r.set('expirar_apos_dias', 3)
        r.set('escalar_para', 'gestor_dono')
        r.set('quem_reabre', 'gestor_area')
        r.set('atualizado_por', 'Fábio — decisão na T-F4-006 (05/12/2026)')
        r.set('atualizado_em', new Date().toISOString())
        r.set(
          'motivo',
          'Respostas do champion na T-F4-006: escala para gestor + dono da área, 1 dia após o prazo; expira em 3 dias; prazo único de 5 dias; reabre gestor/admin e o dono da área.',
        )
        app.save(r)
      }
    } catch (err) {
      console.error('0061 config_handoff seed: ' + String(err))
    }

    // ---------------------------------------------------------------- prazo único nas 10 áreas
    try {
      const areas = app.findAllRecords('areas_handoff')
      for (const a of areas) {
        if ((a.getInt('prazo_padrao_dias') || 0) === 0) {
          a.set('prazo_padrao_dias', 5)
          app.save(a)
        }
      }
    } catch (err) {
      console.error('0061 prazo por área: ' + String(err))
    }

    // ---------------------------------------------------------------- auditoria.handoff_id_ref
    try {
      const aud = app.findCollectionByNameOrId('auditoria')
      if (!aud.fields.getByName('handoff_id_ref')) {
        aud.fields.add(new TextField({ name: 'handoff_id_ref', required: false, max: 40 }))
        app.save(aud)
      }
    } catch (err) {
      console.error('0061 auditoria: ' + String(err))
    }

    // ---------------------------------------------------------------- alçadas
    try {
      const alc = app.findCollectionByNameOrId('matriz_alcadas')
      const existentes = []
      for (const r of app.findAllRecords('matriz_alcadas')) existentes.push(r.getString('acao'))
      const novas = [
        ['escalar_handoff', 'gestor'],
        ['reabrir_handoff', 'vendedor'],
        ['configurar_handoff', 'gestor'],
      ]
      for (const par of novas) {
        if (existentes.indexOf(par[0]) >= 0) continue
        const r = new Record(alc)
        r.set('superficie', 'handoff')
        r.set('acao', par[0])
        r.set('papel_minimo', par[1])
        r.set('fonte', 'T-F4-006 (SPEC-4-003) — atraso, timeout, escalonamento e reabertura')
        app.save(r)
      }
    } catch (err) {
      console.error('0061 alçadas: ' + String(err))
    }

    console.log('0061: handoffs com expirado e carimbos; config_handoff semeada; prazo 5 nas áreas')
  },
  (app) => {
    try {
      const handoffs = app.findCollectionByNameOrId('handoffs')
      const remover = [
        'escalado_em',
        'escalado_para',
        'motivo_escalonamento',
        'escalonamentos',
        'expira_em',
        'expirado_em',
        'reaberto_em',
        'reaberto_por',
        'motivo_reabertura',
      ]
      for (const nome of remover) {
        try {
          handoffs.fields.removeByName(nome)
        } catch (_) {}
      }
      const estado = handoffs.fields.getByName('estado')
      if (estado) estado.values = ['enviado', 'aceito', 'recusado', 'concluido']
      const restantes = []
      for (const sql of handoffs.indexes) {
        if (sql.indexOf('idx_handoff_ativo_por_area') >= 0) continue
        restantes.push(sql)
      }
      restantes.push(
        "CREATE UNIQUE INDEX idx_handoff_ativo_por_area ON handoffs (pedido_id, area) WHERE estado != 'recusado'",
      )
      handoffs.indexes = restantes
      app.save(handoffs)
    } catch (_) {}
    try {
      app.deleteTable('config_handoff')
    } catch (_) {}
    try {
      const aud = app.findCollectionByNameOrId('auditoria')
      try {
        aud.fields.removeByName('handoff_id_ref')
      } catch (_) {}
      app.save(aud)
    } catch (_) {}
    try {
      for (const r of app.findAllRecords('matriz_alcadas')) {
        const a = r.getString('acao')
        if (['escalar_handoff', 'reabrir_handoff', 'configurar_handoff'].indexOf(a) >= 0) {
          app.delete(r)
        }
      }
    } catch (_) {}
  },
)
