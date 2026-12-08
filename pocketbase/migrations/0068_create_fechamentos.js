// 0068_create_fechamentos.js
// T-F5-04 (SPEC-5-001) — ACEITE FINAL E FECHAMENTO HUMANO.
//
// DECISÕES DO CHAMPION (08/12/2026) — este arquivo segue exatamente o que ele respondeu:
//   1. COMO O CLIENTE CONFIRMA: por E-MAIL. O sistema NÃO lê caixa de e-mail (não existe
//      integração de e-mail neste projeto, e criar uma não foi pedido). O aceite entra como
//      REGISTRO do vendedor/gestor: de quem veio, quando, o trecho da mensagem e quem digitou.
//   2. QUEM REGISTRA O ACEITE: vendedor dono do pedido e gestor/admin.
//   3. QUEM ENCERRA O PEDIDO: vendedor dono do pedido e gestor/admin.
//
// POR QUE UMA COLEÇÃO NOVA, e não `pedidos.estado`:
//   `pedidos.estado` tem 4 valores (rascunho, pendente, revisao_necessaria,
//   pronto_para_atendimento) e todos descrevem a ENTRADA do pedido — funil das fases 1 e 2.
//   Enfiar "encerrado" naquela lista misturaria o funil de entrada com o fechamento comercial
//   e reescreveria o significado de um campo vivo. O fechamento é um ATO, com autor, data e
//   motivo, e por isso mora em registro próprio — como `envios` e `handoffs`.
//
// A TRAVA NÃO MORA NA RLS. `pedidos` tem updateRule aberta desde a criação, então qualquer
// pessoa autenticada escreve. A condição de encerrar é verificada NO SERVIDOR, no hook
// `fechamento.js`, e a negativa diz em português o que falta. Lição da T-F4-002 (RLS nega
// antes do hook e devolve 404 em vez da regra).
//
// RETENÇÃO: fechamento é ato consumado — deleteRule null. Reabrir não apaga o anterior:
// grava motivo e um novo registro no histórico.
migrate(
  (app) => {
    const collection = new Collection({
      name: 'fechamentos',
      type: 'base',
      // Vendedor lê o do próprio pedido; gestor/admin leem tudo (conferência e trilha).
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || " +
        "(@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
      // Toda escrita passa pelas rotas do hook, que aplicam alçada e trava. Não há criação
      // nem edição direta pela API.
      createRule: null,
      updateRule: null,
      deleteRule: null,

      fields: [
        // Identificador legível: FECH-<ano>-<sequência>. Gerado no servidor.
        { name: 'fechamento_id', type: 'text', required: true, max: 40 },
        { name: 'pedido_id', type: 'text', required: true, max: 40 },
        { name: 'cliente_nome', type: 'text', required: false, max: 200 },

        // ---- o que foi aceito ----
        { name: 'proposta_id', type: 'text', required: false, max: 40 },
        { name: 'proposta_versao', type: 'number', required: false, onlyInt: true },

        // ---- o ACEITE FINAL (decisão 1: por e-mail, registrado à mão) ----
        // De quem do lado do cliente veio a confirmação — não se registra aceite no vácuo.
        { name: 'aceite_de', type: 'text', required: false, max: 200 },
        { name: 'aceite_email_de', type: 'text', required: false, max: 200 },
        { name: 'aceite_em', type: 'date', required: false },
        // Como veio. Hoje só e-mail (decisão do champion); a lista existe para não deixar
        // texto livre e para permitir a forma nova quando ele decidir.
        {
          name: 'aceite_forma',
          type: 'select',
          required: false,
          maxSelect: 1,
          values: ['email'],
        },
        // O trecho que comprova — o registro é a prova que o sistema consegue guardar.
        { name: 'aceite_trecho', type: 'text', required: false, max: 2000 },
        // Quem DIGITOU o registro (o ato é dele, não do cliente).
        {
          name: 'aceite_registrado_por_id',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'aceite_registrado_por', type: 'text', required: false, max: 120 },
        { name: 'aceite_registrado_em', type: 'date', required: false },

        // ---- valores conferidos no ato do fechamento (não reescrevem a proposta) ----
        { name: 'valor_conferido', type: 'number', required: false },
        { name: 'desconto_abatido', type: 'number', required: false },

        // ---- áreas que recebem ----
        // Lista conferida no ato: [{area, responsavel, estado}]. Guardada como JSON porque é
        // uma fotografia do momento — a fotografia não pode mudar depois.
        { name: 'areas_conferidas', type: 'json', required: false },

        // ---- estado do fechamento ----
        {
          name: 'estado',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['aceite_registrado', 'encerrado', 'reaberto'],
        },
        { name: 'encerrado_em', type: 'date', required: false },
        {
          name: 'encerrado_por_id',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'encerrado_por', type: 'text', required: false, max: 120 },
        { name: 'motivo_reabertura', type: 'text', required: false, max: 2000 },
        { name: 'reaberto_em', type: 'date', required: false },
        { name: 'reaberto_por', type: 'text', required: false, max: 120 },

        // Dono do pedido — é por ele que a leitura do vendedor é filtrada.
        {
          name: 'vendedor_id',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'vendedor_nome', type: 'text', required: false, max: 120 },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(collection)

    const col = app.findCollectionByNameOrId('fechamentos')
    col.addIndex('idx_fechamentos_id', true, 'fechamento_id', '')
    // NÃO é único: reabrir e fechar de novo gera histórico — o mais recente manda.
    col.addIndex('idx_fechamentos_pedido', false, 'pedido_id', '')
    col.addIndex('idx_fechamentos_estado', false, 'estado', '')
    app.save(col)

    // ---- alçadas (fail-closed: sem linha na matriz, a ação é NEGADA) ----
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'fechamento',
        acao: 'registrar_aceite_final',
        papel_minimo: 'vendedor',
        alcada_extra: 'Vendedor dono do pedido; gestor/admin em nome dele',
      },
      {
        superficie: 'fechamento',
        acao: 'encerrar_pedido',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono do pedido; gestor/admin em nome dele. Só com aceite registrado, sem pagamento pendente ou divergente e sem área atrasada ou sem responsável',
      },
      {
        superficie: 'fechamento',
        acao: 'reabrir_fechamento',
        papel_minimo: 'vendedor',
        alcada_extra: 'Vendedor dono do pedido; gestor/admin em nome dele. Exige motivo',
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
      r.set('fonte', 'Decisão do champion 08/12/2026 (T-F5-04)')
      r.set('responsavel', 'Fábio')
      app.save(r)
    }
  },
  (app) => {
    for (const acao of ['registrar_aceite_final', 'encerrar_pedido', 'reabrir_fechamento']) {
      try {
        const r = app.findFirstRecordByData('matriz_alcadas', 'acao', acao)
        app.delete(r)
      } catch (_) {}
    }
    app.delete(app.findCollectionByNameOrId('fechamentos'))
  },
)
