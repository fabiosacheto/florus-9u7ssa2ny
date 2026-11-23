// 0041_create_envios.js
// T-F3-006 — Envio da proposta com registro, e a CONFIRMAÇÃO DE RECEBIMENTO (SPEC-3-004).
//
// DECISÕES DO CHAMPION (23/11/2026) — este arquivo segue exatamente o processo dele:
//   1. A entrega é MANUAL: o vendedor gera o PDF pelo sistema, baixa e envia pelo WhatsApp.
//      O sistema NÃO envia nada; ele REGISTRA o ato. Nenhuma integração externa.
//   2. O sistema é o dono do controle — o DataCrazy será desativado quando o Skip estiver pronto.
//   3. DOIS atos, não três (o champion recusou meu desenho de dois marcos separados):
//        ENVIO        → data/hora + canal (WhatsApp ou e-mail) + destinatário
//        CONFIRMAÇÃO  → um ato só, que significa "o cliente recebeu E as dúvidas foram
//                       esclarecidas". Isso acontece numa ligação: recebimento e
//                       entendimento são simultâneos, não são dois registros.
//      Motivo do champion: o vendedor envia e encerra o processo; obrigá-lo a falar com o
//      cliente é o objetivo. Um campo por ato REAL dele — não processo enfeitando o sistema.
//
// ORDEM DO PROCESSO (regra viva): não se confirma antes de enviar. O hook recusa.
//
// RETENÇÃO: envio é ato consumado, não se apaga — deleteRule null.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'envios',
      type: 'base',
      // Vendedor lê os próprios; gestor/admin leem tudo (auditoria e trilha).
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      createRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
      updateRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      deleteRule: null, // retenção: envio não é apagado

      fields: [
        // Identificador legível: ENV-<ano>-<sequência>. Gerado no servidor.
        { name: 'envio_id', type: 'text', required: true, max: 40 },

        // ---- o que foi enviado ----
        // Proposta OU folder (um dos dois, nunca os dois ao mesmo tempo).
        {
          name: 'tipo_documento',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['proposta', 'folder'],
        },
        { name: 'documento_id', type: 'text', required: true, max: 40 },
        { name: 'documento_versao', type: 'number', required: false, onlyInt: true },
        // Vínculo com o pedido, para o gestor olhar o funil inteiro.
        { name: 'pedido_id', type: 'text', required: false, max: 40 },
        { name: 'cliente_nome', type: 'text', required: false, max: 200 },

        // ---- ato 1: ENVIO (o vendedor declara o que fez) ----
        { name: 'enviado_em', type: 'date', required: true },
        {
          name: 'canal',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['whatsapp', 'email'],
        },
        { name: 'destinatario', type: 'text', required: true, max: 200 },
        // Quem declarou: o vendedor dono, ou gestor/admin em nome dele.
        {
          name: 'vendedor_id',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'vendedor_nome', type: 'text', required: false, max: 120 },

        // ---- ato 2: CONFIRMAÇÃO DE RECEBIMENTO (só depois de falar com o cliente) ----
        // Vazio = enviada, aguardando confirmação. Preenchido = o cliente recebeu E
        // as dúvidas foram esclarecidas (decisão do champion: os dois numa ligação só).
        { name: 'confirmado_em', type: 'date', required: false },
        { name: 'confirmado_por', type: 'text', required: false, max: 120 },
        // Com quem do lado do cliente se falou — não se confirma no vácuo.
        { name: 'contato_confirmacao', type: 'text', required: false, max: 200 },
        // Como foi a conversa (ligação, reunião, mensagem) — texto livre e opcional.
        { name: 'meio_confirmacao', type: 'text', required: false, max: 60 },
        // Registro do que foi esclarecido / o que ficou pendente. Opcional.
        { name: 'observacoes', type: 'text', required: false, max: 2000 },

        // Estado derivado, para consulta e trilha (o hook mantém coerente).
        {
          name: 'estado',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['enviado', 'confirmado', 'falhou'],
        },
        // Marca a tentativa que não concluiu (falha de gravação/registro) e precisa
        // reconciliação visível — padrão T-F1-008 / CA-3-021.
        { name: 'pendencia_reconciliacao', type: 'text', required: false, max: 500 },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(collection)

    const col = app.findCollectionByNameOrId('envios')
    col.addIndex('idx_envios_envio_id', true, 'envio_id', '')
    // CA-3-020: reenvio idempotente por documento+versão+destinatário.
    col.addIndex(
      'idx_envios_idempotencia',
      true,
      'documento_id, documento_versao, destinatario',
      '',
    )
    col.addIndex('idx_envios_estado', false, 'estado', '')
    col.addIndex('idx_envios_pedido', false, 'pedido_id', '')
    app.save(col)

    // ---- alçadas novas (RN-3.014 / CA-3-019 fail-closed) ----
    // Sem estas linhas o hook NEGA todo envio e toda confirmação — é o comportamento
    // correto (fail-closed). Decisão do champion: o vendedor dono registra; gestor/admin
    // também podem registrar em nome dele.
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'envio',
        acao: 'registrar_envio',
        papel_minimo: 'vendedor',
        alcada_extra: 'Vendedor dono do documento; gestor/admin em nome dele',
        fonte: 'Decisão do champion 23/11/2026 (T-F3-006)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'envio',
        acao: 'confirmar_recebimento',
        papel_minimo: 'vendedor',
        alcada_extra: 'Vendedor dono do documento; gestor/admin em nome dele',
        fonte: 'Decisão do champion 23/11/2026 (T-F3-006)',
        responsavel: 'Fábio',
      },
    ]
    for (const a of acoes) {
      // Idempotente: a matriz tem índice único em (superficie, acao).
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
  },
  (app) => {
    // Reverte as alçadas criadas aqui (por ação, não por id).
    for (const acao of ['registrar_envio', 'confirmar_recebimento']) {
      try {
        const r = app.findFirstRecordByData('matriz_alcadas', 'acao', acao)
        app.delete(r)
      } catch (_) {}
    }
    app.delete(app.findCollectionByNameOrId('envios'))
  },
)
