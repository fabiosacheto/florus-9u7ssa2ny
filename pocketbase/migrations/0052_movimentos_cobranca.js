// 0052_movimentos_cobranca.js
// T-F4-004 (SPEC-4-002, onda 4) — PAGAMENTO, PENDÊNCIA, CRÉDITO/REEMBOLSO E CONCILIAÇÃO.
//
// O QUE JÁ EXISTIA (T-F4-003) e NÃO se recria: a coleção `cobrancas`, com `estado`
// (observada/confirmada/pendente/creditada/reembolsada), `dono_pendencia`, `prazo_em`, `motivo`
// e os campos de reembolso. O que faltava era o LIVRO DO MOVIMENTO: uma linha por ato de dinheiro,
// com quem fez, quando, quanto entrou e por quê. Isso é esta coleção.
//
// AS QUATRO DECISÕES DO CHAMPION (30/11/2026), que o desenho obedece:
//   1. QUEM CONFIRMA O PAGAMENTO É O PRÓPRIO VENDEDOR — não o Financeiro. Ele também pode anexar
//      o comprovante, e isso é OPCIONAL (nunca obrigatório).
//   2. O FINANCEIRO CONFERE NO SISTEMA DELE ("Sistema do Financeiro") — então o Skip REGISTRA e
//      o Financeiro reconcilia fora; nenhuma integração se presume (gate do consultor).
//   3. DIVERGÊNCIA: O PEDIDO ESPERA. Nada avança até a pendência ser resolvida. Por isso a
//      divergência vira `pendente` COM dono e prazo, e a produção não começa com dinheiro em aberto.
//   4. O DESCONTO DOS R$ 300 É REGISTRADO NO SISTEMA e aplicado NO FECHAMENTO — não vira linha
//      na proposta. O documento enviado ao cliente não é reescrito (decisão da Fase 3).
//
// POR QUE NÃO SE CRIA O PAPEL "financeiro": todos os hooks de alçada usam a precedência
// vendedor:1 / gestor:2 / admin:3 e RECUSAM papel fora dela (fail-closed). Criar papel novo
// obrigaria a reabrir essa tabela em todos os hooks já provados, e cada esquecimento vira negativa
// silenciosa em algo que hoje funciona. A autorização de quem confirma é LISTA CONFIGURADA
// (`config_cobranca.confirmadores`), o mesmo mecanismo que já funciona para a cortesia.

migrate(
  (app) => {
    // ---------- 1. a coleção do movimento ----------
    let jaExiste = false
    try {
      app.findCollectionByNameOrId('movimentos_cobranca')
      jaExiste = true
    } catch (_) {
      jaExiste = false
    }
    if (!jaExiste) {
      const mov = new Collection({
        name: 'movimentos_cobranca',
        type: 'base',
        // vendedor vê o dinheiro das SUAS propostas; gestor/admin veem tudo (conciliação).
        listRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        viewRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)",
        // A gravação passa OBRIGATORIAMENTE pelas rotas do hook (alçada conferida lá).
        createRule: null,
        updateRule: null,
        // Dinheiro não se apaga. Retenção, como a Fase 3 decidiu para trilha de dinheiro.
        deleteRule: null,
        fields: [
          { name: 'movimento_id', type: 'text', required: true },
          { name: 'cobranca_id', type: 'text', required: true },
          { name: 'cobranca_record', type: 'text' },
          { name: 'aceite_id', type: 'text' },
          { name: 'proposta_id', type: 'text' },
          { name: 'pedido_id', type: 'text' },
          { name: 'cliente_nome', type: 'text' },
          {
            name: 'vendedor_id',
            type: 'relation',
            collectionId: '_pb_users_auth_',
            maxSelect: 1,
            cascadeDelete: false,
          },
          {
            // pagamento = dinheiro entrou · pendencia = divergência aberta ·
            // resolucao = pendência fechada · credito = abatimento · reembolso = devolução
            name: 'tipo',
            type: 'select',
            maxSelect: 1,
            values: ['pagamento', 'pendencia', 'resolucao', 'credito', 'reembolso'],
          },
          { name: 'valor', type: 'number' },
          // O valor DEVIDO no instante do ato. Fica congelado: é o que impede o número de ser
          // "ajustado" depois para fechar a conta.
          { name: 'valor_cobrado', type: 'number' },
          { name: 'divergencia', type: 'number' },
          {
            name: 'forma',
            type: 'select',
            maxSelect: 1,
            values: ['pix', 'boleto', 'transferencia', 'dinheiro', 'outro'],
          },
          { name: 'data_pagamento', type: 'date' },
          { name: 'comprovante_ref', type: 'text' },
          // o comprovante é OPCIONAL (decisão 1); o arquivo mora aqui quando existe
          {
            name: 'comprovante',
            type: 'file',
            maxSelect: 1,
            maxSize: 10485760,
            mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'],
          },
          { name: 'dono_pendencia', type: 'text' },
          { name: 'prazo_em', type: 'date' },
          { name: 'motivo', type: 'text' },
          { name: 'registrado_por', type: 'text' },
          { name: 'registrado_por_email', type: 'text' },
          { name: 'registrado_em', type: 'date' },
          { name: 'estado_anterior', type: 'text' },
          { name: 'estado_novo', type: 'text' },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_mov_movimento_id ON movimentos_cobranca (movimento_id)',
          'CREATE INDEX idx_mov_cobranca ON movimentos_cobranca (cobranca_id)',
        ],
      })
      app.save(mov)
      console.log('0052: coleção movimentos_cobranca criada')
    }

    // ---------- 1a. o estado próprio das linhas excedentes ----------
    // O select de `estado` precisa aceitar `excedente_modelo_antigo`, senão o UPDATE abaixo é
    // recusado pela validação do campo.
    try {
      const cobEst = app.findCollectionByNameOrId('cobrancas')
      const campoEstado = cobEst.fields.getByName('estado')
      if (campoEstado) {
        const valores = campoEstado.values ? campoEstado.values() : []
        if (valores.indexOf('excedente_modelo_antigo') < 0) {
          campoEstado.values = valores.concat(['excedente_modelo_antigo'])
          app.save(cobEst)
          console.log('0052: estado excedente_modelo_antigo aceito no campo')
        }
      }
    } catch (err) {
      console.log('0052: não foi possível ampliar o select de estado: ' + String(err))
    }

    // ---------- 1b. O ÍNDICE ÚNICO QUE A T-F4-003 DEIXOU SEM CRIAR ----------
    // DEFEITO ENCONTRADO AQUI (30/11), investigando por que ESTA migration falhava: a migration
    // 0050 declarou `idx_cobranca_por_amostra` UNIQUE em (proposta_id, rodada) — a regra do
    // champion de "uma cobrança por amostra" — mas o índice NUNCA existiu no banco. Cada
    // `app.save(cobrancas)` reenvia o schema inteiro, e o save falhava com "UNIQUE constraint
    // failed" por causa das 10 linhas excedentes do modelo antigo na proposta de ensaio
    // 2026-0079 (todas com valor 0), então o índice era descartado em silêncio. Ou seja: a
    // proteção contra cobrar duas vezes pela mesma amostra NÃO estava valendo.
    //
    // A 0050 já tinha marcado essas linhas como `pendente`, com o motivo escrito — o que faltou
    // era um estado PRÓPRIO para elas: "pendente" é o estado de uma dívida em aberto, e uma linha
    // que não cobra nada (valor 0) não é dívida nenhuma. Passam a `excedente_modelo_antigo`,
    // que é o que são: histórico do modelo errado, preservado, fora do caminho.
    // NADA É APAGADO: valor, motivo e autoria continuam legíveis.
    try {
      app
        .db()
        .newQuery(
          "UPDATE cobrancas SET estado = 'excedente_modelo_antigo' " +
            "WHERE estado = 'pendente' AND (valor IS NULL OR valor = 0)",
        )
        .execute()
      console.log('0052: linhas excedentes do modelo antigo (valor 0) separadas de pendente')
    } catch (err) {
      console.log('0052: não foi possível separar as excedentes: ' + String(err))
    }
    // agora o índice único cabe, e vale para todas as cobranças que cobram de verdade
    try {
      const cobIdx = app.findCollectionByNameOrId('cobrancas')
      cobIdx.removeIndex('idx_cobranca_por_amostra')
      cobIdx.addIndex(
        'idx_cobranca_por_amostra',
        true,
        'proposta_id, rodada',
        "estado != 'excedente_modelo_antigo'",
      )
      app.save(cobIdx)
      console.log('0052: índice único por amostra (proposta+rodada) criado de verdade')
    } catch (err) {
      throw new Error('Não foi possível criar o índice único por amostra: ' + String(err))
    }

    // ---------- 2. o resumo do pagamento também na cobrança ----------
    // O movimento é a história completa; estes campos são o retrato rápido na carteira.
    const cob = app.findCollectionByNameOrId('cobrancas')
    if (!cob.fields.getByName('pagamento_em')) {
      cob.fields.add(new DateField({ name: 'pagamento_em' }))
    }
    if (!cob.fields.getByName('valor_pago')) {
      cob.fields.add(new NumberField({ name: 'valor_pago' }))
    }
    if (!cob.fields.getByName('forma_pagamento')) {
      cob.fields.add(
        new SelectField({
          name: 'forma_pagamento',
          maxSelect: 1,
          values: ['pix', 'boleto', 'transferencia', 'dinheiro', 'outro'],
        }),
      )
    }
    if (!cob.fields.getByName('confirmado_por')) {
      cob.fields.add(new TextField({ name: 'confirmado_por' }))
    }
    if (!cob.fields.getByName('confirmado_por_email')) {
      cob.fields.add(new TextField({ name: 'confirmado_por_email' }))
    }
    if (!cob.fields.getByName('comprovante')) {
      cob.fields.add(
        new FileField({
          name: 'comprovante',
          maxSelect: 1,
          maxSize: 10485760,
          mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'],
        }),
      )
    }
    app.save(cob)

    // ---------- 2b. campos de configuração dos confirmadores ----------
    const cfgCol = app.findCollectionByNameOrId('config_cobranca')
    if (!cfgCol.fields.getByName('confirmadores')) {
      cfgCol.fields.add(new JSONField({ name: 'confirmadores', maxSize: 0 }))
    }
    if (!cfgCol.fields.getByName('confirmadores_ultimo_motivo')) {
      cfgCol.fields.add(new TextField({ name: 'confirmadores_ultimo_motivo' }))
    }
    app.save(cfgCol)

    // ---------- 3. quem confirma o pagamento (lista configurada, não papel novo) ----------
    // Decisão 1: é o VENDEDOR — o dono da proposta. A lista semeada autoriza todos os vendedores;
    // gestor e admin já entram pela alçada. Configurável depois, por gestor/admin, com motivo.
    const cfg = app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
    if (!cfg.getString('confirmadores')) {
      cfg.set('confirmadores', JSON.stringify(['vendedor']))
      cfg.set(
        'confirmadores_ultimo_motivo',
        'Definição inicial: o próprio vendedor confirma (champion 30/11/2026)',
      )
      app.save(cfg)
      console.log('0052: confirmadores definidos (vendedor)')
    }

    // ---------- 4. as alçadas do dinheiro ----------
    // Sem estas linhas o hook fail-closed NEGARIA toda confirmação — foi o achado da análise.
    const alcadas = app.findCollectionByNameOrId('matriz_alcadas')
    // [acao, papel_minimo, superficie, responsavel, extra]
    const novas = [
      [
        'confirmar_pagamento_amostra',
        'vendedor',
        'amostra-dinheiro',
        'Vendedor dono (e gestor/admin)',
        'Decisão do champion 30/11/2026: "o próprio vendedor" confirma; comprovante opcional; divergência vira pendência e o pedido espera',
      ],
      [
        'registrar_pendencia_amostra',
        'vendedor',
        'amostra-dinheiro',
        'Vendedor dono (e gestor/admin)',
        'Motivo >= 10; dono e prazo gravados; o pedido espera até resolver',
      ],
      [
        'resolver_pendencia_amostra',
        'gestor',
        'amostra-dinheiro',
        'Gestor comercial / admin',
        'Motivo >= 10; só resolve cobrança que está em pendência; confirma se o pago fecha com o devido',
      ],
      [
        'conciliar_cobranca',
        'gestor',
        'amostra-dinheiro',
        'Gestor comercial / admin',
        'Leitura da lista de cobranças para conferência contra o Sistema do Financeiro',
      ],
      [
        'registrar_credito_amostra',
        'admin',
        'amostra-dinheiro',
        'Gestor comercial (admin)',
        'Motivo >= 10; o desconto é registrado no sistema e aplicado no fechamento — a proposta não é reescrita',
      ],
      [
        'registrar_reembolso_amostra',
        'admin',
        'amostra-dinheiro',
        'Gestor comercial (admin)',
        'Motivo >= 10; só com pagamento confirmado; preserva o registro original',
      ],
    ]
    for (const par of novas) {
      let existe = null
      try {
        existe = app.findFirstRecordByData('matriz_alcadas', 'acao', par[0])
      } catch (_) {
        existe = null
      }
      if (!existe) {
        const r = new Record(alcadas)
        r.set('acao', par[0])
        r.set('papel_minimo', par[1])
        r.set('superficie', par[2])
        r.set('responsavel', par[3])
        r.set('alcada_extra', par[4])
        r.set('fonte', 'Decisão do champion 30/11/2026 (T-F4-004)')
        app.save(r)
        console.log('0052: alçada criada ' + par[0] + ' -> ' + par[1])
      }
    }
  },
  (app) => {
    // rollback: a coleção sai; os campos e alçadas novos saem; configuração volta ao que era.
    try {
      app.delete(app.findCollectionByNameOrId('movimentos_cobranca'))
    } catch (_) {}

    try {
      const cob = app.findCollectionByNameOrId('cobrancas')
      for (const c of [
        'pagamento_em',
        'valor_pago',
        'forma_pagamento',
        'confirmado_por',
        'confirmado_por_email',
        'comprovante',
      ]) {
        try {
          cob.fields.removeByName(c)
        } catch (_) {}
      }
      app.save(cob)
    } catch (_) {}

    try {
      const cfgCol = app.findCollectionByNameOrId('config_cobranca')
      for (const c of ['confirmadores', 'confirmadores_ultimo_motivo']) {
        try {
          cfgCol.fields.removeByName(c)
        } catch (_) {}
      }
      app.save(cfgCol)
    } catch (_) {}

    try {
      const nomes = [
        'confirmar_pagamento_amostra',
        'registrar_pendencia_amostra',
        'resolver_pendencia_amostra',
        'conciliar_cobranca',
        'registrar_credito_amostra',
        'registrar_reembolso_amostra',
      ]
      for (const n of nomes) {
        try {
          app.delete(app.findFirstRecordByData('matriz_alcadas', 'acao', n))
        } catch (_) {}
      }
    } catch (_) {}
  },
)
