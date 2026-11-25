// 0045_create_followups.js — recarga (deploy do backend)
// T-F4-001 (SPEC-4-001, onda 1) — PRÓXIMA AÇÃO depois do envio + FILA DE OPORTUNIDADES.
//
// INSUMOS DECIDIDOS PELO CHAMPION (26/11/2026) — não são números meus:
//   • SLA padrão = 3 dias, contado do envio registrado; CONFIGURÁVEL e trocável depois,
//     com a troca registrada na trilha (de→para, autor, data).
//   • Fila: gestor e admin veem tudo; vendedor vê só as oportunidades dele.
//
// REGRA DA FASE (escopo, dita pelo champion): o follow-up NÃO envia mensagem, NÃO negocia,
// NÃO desqualifica e NÃO fecha sozinho. Ele ORGANIZA: diz o que acontece agora, quem faz e
// até quando. Quem age é o vendedor, no WhatsApp, e registra o resultado no sistema.
//
// DESENHO:
//   1. o envio registrado (Fase 3) dispara a criação da próxima ação — hook
//      followup_proxima_acao.js, 1 follow-up por envio (índice único em `envio_id`);
//   2. o prazo nasce do SLA vigente no momento da criação e fica GRAVADO no registro
//      (`sla_dias` + `prazo_em`): mudar o SLA depois não reescreve o passado;
//   3. a fila (tela) lê `followups` + `envios` e mostra a idade e o atraso;
//   4. a alteração do SLA passa por alçada e por motivo, com evento na trilha.
//
// O QUE ESTA MIGRATION NÃO FAZ: não mexe em `envios`, `propostas`, `folders` (só leitura),
// não envia nada e não cria ação de adiar/encerrar/reabrir — isso é a T-F4-002, onda 2.
//
// RETENÇÃO: follow-up não se apaga (deleteRule null) — é registro de acompanhamento.

migrate(
  (app) => {
    // ============================== 1. coleção `followups` ==============================
    const collection = new Collection({
      name: 'followups',
      type: 'base',
      // Fila: gestor/admin veem tudo; vendedor vê só o que é dele (decisão do champion).
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      // Criação normal é do SERVIDOR (hook do envio). Via API, só gestor/admin — é o caminho
      // de recuperação de um envio sem próxima ação (criação manual auditada).
      createRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      // Alteração pela tela entra na T-F4-002 (adiar/encerrar/reabrir, com motivo). Até lá
      // nada é editável por API: fail-closed, em vez de campo aberto sem regra.
      updateRule: null,
      deleteRule: null, // retenção

      fields: [
        // Identificador legível: FU-<ano>-<sequência>. Gerado no servidor.
        { name: 'followup_id', type: 'text', required: true, max: 40 },

        // ---- de onde nasceu ----
        { name: 'envio_id', type: 'text', required: true, max: 40 },
        { name: 'pedido_id', type: 'text', required: false, max: 40 },
        { name: 'cliente_nome', type: 'text', required: false, max: 200 },
        { name: 'documento_id', type: 'text', required: false, max: 40 },
        { name: 'documento_versao', type: 'number', required: false, onlyInt: true },
        { name: 'canal', type: 'text', required: false, max: 20 },
        { name: 'destinatario', type: 'text', required: false, max: 200 },

        // ---- a próxima ação: o quê, quem, até quando ----
        { name: 'proxima_acao', type: 'text', required: true, max: 300 },
        {
          name: 'vendedor_id',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'vendedor_nome', type: 'text', required: false, max: 120 },
        // SLA vigente no momento da criação, gravado por extenso no registro.
        { name: 'sla_dias', type: 'number', required: true, onlyInt: true, min: 1 },
        { name: 'enviado_em', type: 'date', required: false },
        { name: 'prazo_em', type: 'date', required: true },

        // ---- estado (a T-F4-002 abre adiar/encerrar/reabrir com motivo) ----
        {
          name: 'estado',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['aberta', 'concluida', 'encerrada'],
        },
        // Como o registro nasceu: pelo envio (automático), pela migração de backfill ou por
        // criação manual auditada de gestor/admin.
        {
          name: 'origem',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['envio', 'migracao', 'manual'],
        },
        // Motivo obrigatório na criação manual e nas transições futuras.
        { name: 'motivo', type: 'text', required: false, max: 500 },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(collection)

    const col = app.findCollectionByNameOrId('followups')
    // 1 follow-up por envio — idempotência (a fila não duplica a mesma oportunidade).
    col.addIndex('idx_followups_envio', true, 'envio_id', '')
    col.addIndex('idx_followups_followup_id', true, 'followup_id', '')
    col.addIndex('idx_followups_estado', false, 'estado', '')
    col.addIndex('idx_followups_prazo', false, 'prazo_em', '')
    col.addIndex('idx_followups_vendedor', false, 'vendedor_id', '')
    app.save(col)

    // ========================= 2. coleção `config_followup` =========================
    // Parâmetro governado (não número no código): o SLA padrão do follow-up.
    const config = new Collection({
      name: 'config_followup',
      type: 'base',
      // Leitura para quem está autenticado (a tela mostra o SLA vigente); escrita só
      // gestor/admin, sempre com motivo, e auditada pelo hook followup_config_sla.js.
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: null, // a semente é da migration; ninguém cria configuração por API
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null,
      fields: [
        { name: 'chave', type: 'text', required: true, max: 40 },
        { name: 'sla_dias', type: 'number', required: true, onlyInt: true, min: 1, max: 365 },
        { name: 'atualizado_por', type: 'text', required: false, max: 120 },
        { name: 'atualizado_em', type: 'date', required: false },
        { name: 'motivo', type: 'text', required: false, max: 500 },
        { name: 'fonte', type: 'text', required: false, max: 300 },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(config)
    const colCfg = app.findCollectionByNameOrId('config_followup')
    colCfg.addIndex('idx_config_followup_chave', true, 'chave', '')
    app.save(colCfg)

    // ---- semente: SLA = 3 dias (decisão do champion, 26/11/2026) ----
    let cfg = null
    try {
      cfg = app.findFirstRecordByData('config_followup', 'chave', 'followup')
    } catch (_) {
      cfg = null
    }
    if (!cfg) {
      const r = new Record(app.findCollectionByNameOrId('config_followup'))
      r.set('chave', 'followup')
      r.set('sla_dias', 3)
      r.set('atualizado_por', 'Fábio (champion)')
      r.set('atualizado_em', new Date().toISOString())
      r.set('motivo', 'SLA padrão escolhido pelo champion na abertura da T-F4-001')
      r.set('fonte', 'Decisão do champion 26/11/2026 (T-F4-001)')
      app.save(r)
    }

    // ============================== 3. alçadas (fail-closed) ==============================
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'followup',
        acao: 'configurar_sla',
        papel_minimo: 'gestor',
        alcada_extra: 'Gestor ou administrador; motivo >= 10 obrigatório; troca auditada de→para',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-001)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'followup',
        acao: 'criar_followup_manual',
        papel_minimo: 'gestor',
        alcada_extra:
          'Recuperação de envio sem próxima ação; motivo >= 10 obrigatório; evento na trilha',
        fonte: 'SPEC-4-001 (follow-up órfão = criação manual auditada)',
        responsavel: 'Fábio',
      },
    ]
    for (const a of acoes) {
      let existe = null
      try {
        existe = app.findFirstRecordByData('matriz_alcadas', 'acao', a.acao)
      } catch (_) {
        existe = null
      }
      if (existe) continue
      const r = new Record(matriz)
      r.set('superficie', a.superficie)
      r.set('acao', a.acao)
      r.set('papel_minimo', a.papel_minimo)
      r.set('alcada_extra', a.alcada_extra)
      r.set('fonte', a.fonte)
      r.set('responsavel', a.responsavel)
      app.save(r)
    }

    // ============ 4. backfill: todo envio AINDA AGUARDANDO ganha sua próxima ação ============
    // Os 12 envios já registrados na Fase 3 não podem ficar sem follow-up — o caso real da
    // Maria Erotides (ENV-2026-0012) é justamente o que a fila precisa mostrar. Só entram os
    // envios com estado 'enviado' (aguardando confirmação); confirmado e falhou já têm
    // desfecho registrado na Fase 3.
    let slaDias = 3
    try {
      const c = app.findFirstRecordByData('config_followup', 'chave', 'followup')
      slaDias = c.getInt('sla_dias') || 3
    } catch (_) {
      slaDias = 3
    }

    let envios = []
    try {
      envios = app.findRecordsByFilter('envios', "estado = 'enviado'", 'created', 500, 0)
    } catch (_) {
      envios = []
    }

    const anoAtual = new Date().getFullYear()
    let seq = 0
    try {
      const existentes = app.findRecordsByFilter('followups', '', '-followup_id', 500, 0)
      for (const x of existentes) {
        const partes = String(x.getString('followup_id') || '').split('-')
        const n = parseInt(partes[2], 10)
        if (!isNaN(n) && n > seq) seq = n
      }
    } catch (_) {
      seq = 0
    }

    for (const env of envios) {
      const envioId = env.getString('envio_id')
      if (!envioId) continue
      // idempotente: se já existe follow-up deste envio, não cria outro
      let jaExiste = null
      try {
        jaExiste = app.findFirstRecordByData('followups', 'envio_id', envioId)
      } catch (_) {
        jaExiste = null
      }
      if (jaExiste) continue

      const enviadoEmStr = String(
        env.getString('enviado_em') || env.getString('created') || '',
      ).replace(' ', 'T')
      const enviadoEm = new Date(enviadoEmStr)
      const base = isNaN(enviadoEm.getTime()) ? new Date() : enviadoEm
      const prazo = new Date(base.getTime() + slaDias * 24 * 60 * 60 * 1000)

      const r = new Record(app.findCollectionByNameOrId('followups'))
      seq += 1
      r.set('followup_id', 'FU-' + anoAtual + '-' + String(seq).padStart(4, '0'))
      r.set('envio_id', envioId)
      r.set('pedido_id', env.getString('pedido_id') || '')
      r.set('cliente_nome', env.getString('cliente_nome') || '')
      r.set('documento_id', env.getString('documento_id') || '')
      r.set('documento_versao', env.getInt('documento_versao') || 0)
      r.set('canal', env.getString('canal') || '')
      r.set('destinatario', env.getString('destinatario') || '')
      r.set(
        'proxima_acao',
        'Confirmar com o cliente o recebimento da proposta e esclarecer as dúvidas',
      )
      r.set('vendedor_id', env.getString('vendedor_id') || '')
      r.set('vendedor_nome', env.getString('vendedor_nome') || '')
      r.set('sla_dias', slaDias)
      r.set('enviado_em', base.toISOString())
      r.set('prazo_em', prazo.toISOString())
      r.set('estado', 'aberta')
      r.set('origem', 'migracao')
      r.set('motivo', '')
      app.save(r)
    }
  },
  (app) => {
    // Reverte as alçadas criadas aqui e as duas coleções novas (nada da Fase 3 é tocado).
    for (const acao of ['configurar_sla', 'criar_followup_manual']) {
      try {
        const r = app.findFirstRecordByData('matriz_alcadas', 'acao', acao)
        app.delete(r)
      } catch (_) {}
    }
    try {
      app.delete(app.findCollectionByNameOrId('followups'))
    } catch (_) {}
    try {
      app.delete(app.findCollectionByNameOrId('config_followup'))
    } catch (_) {}
  },
)
