// 0048_amostras_aceite_cobranca.js
// T-F4-003 (SPEC-4-002, onda 3) — ACEITE DA AMOSTRA E COBRANÇA OBSERVADA.
//
// A REGRA, nas palavras do champion (26/11/2026) — é regra de DINHEIRO, não se reinterpreta:
//   • Só se cobra amostra de quem NÃO é cliente. Cliente Florus não paga amostra.
//   • Não-cliente que VISITOU a fábrica → cortesia (a visita é o que gera a cortesia).
//   • Não-cliente que NÃO visitou (telefone/vídeo) → cobra o valor padrão, hoje R$ 300,00.
//   • Lead ESTRATÉGICO pode ter cortesia mesmo sem ter visitado a fábrica — decisão do gestor.
//   • SEGUNDA AMOSTRA NUNCA É COBRADA: recebeu amostra (paga ou cortesia) e não gostou
//     (cheiro, textura, desempenho) → a nova amostra não é cobrada, MESMO DE OUTRA LINHA.
//   • Não cobrar e mudar valor (para mais ou para menos) exigem aprovação do GESTOR.
//     Nesta conta, o champion confirmou: SÓ O FÁBIO aprova cortesia e valor.
//
// POR QUE COLEÇÃO PRÓPRIA (e não editar a tabela da proposta):
//   A tabela `amostras` vive DENTRO do documento e só é editável em rascunho — numa proposta
//   revisada o sistema nega (provado: 400, "as amostras de uma proposta revisada não mudam no
//   lugar"). Mas o aceite nasce DEPOIS do envio, quando o documento já está congelado.
//   Reescrever o que o cliente recebeu é exatamente o que a Fase 3 decidiu impedir. Então o
//   ciclo de teste é registrado aqui, e o documento fica intocado. Quando o champion quiser o
//   documento refletindo o aceite, existe *Criar nova versão* (T-F3-004), sem regra nova.
//
// O QUE ESTA MIGRATION NÃO FAZ: não altera a tabela de amostras da proposta, não altera
// `envios`, não toca na Cotação nem nos campos travados de agosto.

migrate(
  (app) => {
    // ============================================================
    // 1. Os TRÊS FATOS que decidem a cobrança, guardados no PEDIDO.
    //    Nenhum deles existia: `origem_contato` diz por onde a pessoa chegou (Instagram),
    //    não diz se é cliente, se visitou a fábrica nem se é lead estratégico.
    //    (Campos NOVOS — os campos travados do formulário não são tocados.)
    // ============================================================
    const pedidos = app.findCollectionByNameOrId('pedidos')
    if (!pedidos.fields.getByName('eh_cliente')) {
      pedidos.fields.add(new BoolField({ name: 'eh_cliente' }))
    }
    if (!pedidos.fields.getByName('visitou_fabrica')) {
      pedidos.fields.add(new BoolField({ name: 'visitou_fabrica' }))
    }
    if (!pedidos.fields.getByName('visita_em')) {
      pedidos.fields.add(new DateField({ name: 'visita_em' }))
    }
    if (!pedidos.fields.getByName('lead_estrategico')) {
      pedidos.fields.add(new BoolField({ name: 'lead_estrategico' }))
    }
    // de quem são os fatos (para a Trilha poder dizer quem marcou)
    if (!pedidos.fields.getByName('amostra_fatos_por')) {
      pedidos.fields.add(new TextField({ name: 'amostra_fatos_por', max: 120 }))
    }
    if (!pedidos.fields.getByName('amostra_fatos_em')) {
      pedidos.fields.add(new DateField({ name: 'amostra_fatos_em' }))
    }
    app.save(pedidos)

    // ============================================================
    // 2. CONFIGURAÇÃO DA COBRANÇA — o número configurado, não cravado no código.
    //    Mesmo desenho do SLA aprovado na T-F4-001: muda por gestor com motivo, fica na Trilha,
    //    e NÃO reescreve o que já foi cobrado (o valor fica gravado em cada cobrança).
    // ============================================================
    ;(() => {
      let existe = null
      try {
        existe = app.findCollectionByNameOrId('config_cobranca')
      } catch (_) {
        existe = null
      }
      if (!existe) {
        const col = new Collection({
          name: 'config_cobranca',
          type: 'base',
          listRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
          viewRule: "@request.auth.id != ''",
          createRule: null,
          updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
          deleteRule: null,
          fields: [
            { name: 'chave', type: 'text', required: true },
            { name: 'valor_padrao', type: 'number' },
            { name: 'aprovadores', type: 'json' },
            { name: 'ultimo_motivo', type: 'text' },
            { name: 'atualizado_por', type: 'text' },
          ],
          indexes: ['CREATE UNIQUE INDEX idx_config_cobranca_chave ON config_cobranca (chave)'],
        })
        app.save(col)
      }

      // semente: R$ 300,00 e o Fábio como único aprovador de cortesia/valor
      let cfg = null
      try {
        cfg = app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
      } catch (_) {
        cfg = null
      }
      if (!cfg) {
        const colCfg = app.findCollectionByNameOrId('config_cobranca')
        const r = new Record(colCfg)
        r.set('chave', 'amostra')
        r.set('valor_padrao', 300)
        r.set('aprovadores', JSON.stringify(['fabio@florus.com.br']))
        r.set('ultimo_motivo', 'Valor inicial definido pelo champion (26/11/2026)')
        r.set('atualizado_por', 'champion')
        app.save(r)
      }
    })()

    // ============================================================
    // 3. AMOSTRAS_ACEITE — o ciclo de teste como fato registrado.
    // ============================================================
    let existeAceite = null
    try {
      existeAceite = app.findCollectionByNameOrId('amostras_aceite')
    } catch (_) {
      existeAceite = null
    }
    if (!existeAceite) {
      const col = new Collection({
        name: 'amostras_aceite',
        type: 'base',
        // A RLS deixa passar quem tem papel e a REGRA fica no hook (`amostra_aceite.js`):
        // RLS roda antes do hook e devolveria 404 sem motivo, escondendo a razão da negativa.
        listRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        viewRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        createRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
        updateRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        deleteRule: null, // retenção: aceite não se apaga
        fields: [
          { name: 'aceite_id', type: 'text', required: true },
          { name: 'pedido_id', type: 'text' },
          { name: 'proposta_id', type: 'text' },
          { name: 'proposta_versao', type: 'number', onlyInt: true },
          { name: 'followup_id', type: 'text' },
          { name: 'cliente_nome', type: 'text' },
          {
            name: 'vendedor_id',
            type: 'relation',
            collectionId: '_pb_users_auth_',
            maxSelect: 1,
          },
          { name: 'produto_id', type: 'text' },
          { name: 'descricao', type: 'text' },
          { name: 'lote', type: 'text' },
          { name: 'validade', type: 'text' },
          // rodada 1 = primeira amostra; 2 = reposição por recusa; 3…
          { name: 'rodada', type: 'number', onlyInt: true },
          { name: 'amostra_anterior_id', type: 'text' },
          {
            name: 'estado',
            type: 'select',
            maxSelect: 1,
            values: ['enviada', 'aprovada', 'recusada'],
          },
          { name: 'quem_aprovou', type: 'text' },
          { name: 'retorno_em', type: 'date' },
          { name: 'canal_retorno', type: 'text' },
          { name: 'motivo_recusa', type: 'text' },
          { name: 'cobrada', type: 'bool' },
          { name: 'causa_isencao', type: 'text' },
          { name: 'registrado_por', type: 'text' },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_aceite_aceite_id ON amostras_aceite (aceite_id)',
          // a MESMA amostra não é aceita duas vezes na mesma rodada
          'CREATE UNIQUE INDEX idx_aceite_unico ON amostras_aceite (proposta_id, produto_id, rodada)',
        ],
      })
      app.save(col)
    }

    // ============================================================
    // 4. COBRANCAS — o dinheiro observado da amostra.
    // ============================================================
    let existeCob = null
    try {
      existeCob = app.findCollectionByNameOrId('cobrancas')
    } catch (_) {
      existeCob = null
    }
    if (!existeCob) {
      const col = new Collection({
        name: 'cobrancas',
        type: 'base',
        listRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        viewRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        createRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
        updateRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        deleteRule: null, // retenção: cobrança não se apaga
        fields: [
          { name: 'cobranca_id', type: 'text', required: true },
          { name: 'pedido_id', type: 'text' },
          { name: 'proposta_id', type: 'text' },
          { name: 'aceite_id', type: 'text' },
          { name: 'cliente_nome', type: 'text' },
          {
            name: 'vendedor_id',
            type: 'relation',
            collectionId: '_pb_users_auth_',
            maxSelect: 1,
          },
          { name: 'valor', type: 'number' },
          { name: 'valor_padrao', type: 'number' },
          { name: 'regra_aplicada', type: 'text' },
          // cliente | visita_fabrica | estrategia | reposicao_por_recusa
          { name: 'causa_isencao', type: 'text' },
          {
            name: 'estado',
            type: 'select',
            maxSelect: 1,
            values: ['observada', 'confirmada', 'pendente', 'creditada', 'reembolsada'],
          },
          { name: 'dono_pendencia', type: 'text' },
          { name: 'prazo_em', type: 'date' },
          { name: 'motivo', type: 'text' },
          { name: 'autorizado_por', type: 'text' },
          { name: 'autorizado_em', type: 'date' },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_cobranca_cobranca_id ON cobrancas (cobranca_id)',
          // UMA cobrança por amostra — nunca duas (RN-4.007 / CA-4-007)
          'CREATE UNIQUE INDEX idx_cobranca_por_aceite ON cobrancas (aceite_id)',
        ],
      })
      app.save(col)
    }

    // ============================================================
    // 5. ALÇADAS — fail-closed: sem a linha, a ação é negada.
    // ============================================================
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'amostra',
        acao: 'registrar_aceite_amostra',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Vendedor dono da oportunidade e gestor/admin; exige proposta já ENVIADA (amostra nasce depois do valor aprovado); recusa exige motivo >= 10; aceite duplicado negado',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-003) + ordem do processo comercial (T-F3-008)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'amostra',
        acao: 'registrar_cobranca_observada',
        papel_minimo: 'vendedor',
        alcada_extra:
          'Nasce automático do aceite aprovado; valor padrão aplicado pela regra; vendedor NÃO altera valor nem isenta',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-003)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'amostra',
        acao: 'autorizar_cortesia_amostra',
        papel_minimo: 'admin',
        alcada_extra:
          'SÓ O FÁBIO (lista de aprovadores em config_cobranca); motivo >= 10 obrigatório; causa = estrategia; registra autor, data e motivo na Trilha',
        fonte: 'Decisão do champion 26/11/2026: "só o Fábio aprova cortesia e valor"',
        responsavel: 'Fábio',
      },
      {
        superficie: 'amostra',
        acao: 'alterar_valor_amostra',
        papel_minimo: 'admin',
        alcada_extra:
          'SÓ O FÁBIO (lista de aprovadores em config_cobranca); para MAIS ou para MENOS; motivo >= 10; de→para e autor na Trilha; não reescreve cobrança antiga',
        fonte: 'Decisão do champion 26/11/2026 (T-F4-003)',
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
  },
  (app) => {
    for (const acao of [
      'registrar_aceite_amostra',
      'registrar_cobranca_observada',
      'autorizar_cortesia_amostra',
      'alterar_valor_amostra',
    ]) {
      try {
        app.delete(app.findFirstRecordByData('matriz_alcadas', 'acao', acao))
      } catch (_) {}
    }
    for (const nome of ['cobrancas', 'amostras_aceite', 'config_cobranca']) {
      try {
        app.delete(app.findCollectionByNameOrId(nome))
      } catch (_) {}
    }
    const pedidos = app.findCollectionByNameOrId('pedidos')
    for (const campo of [
      'eh_cliente',
      'visitou_fabrica',
      'visita_em',
      'lead_estrategico',
      'amostra_fatos_por',
      'amostra_fatos_em',
    ]) {
      try {
        pedidos.fields.removeByName(campo)
      } catch (_) {}
    }
    app.save(pedidos)
  },
)
