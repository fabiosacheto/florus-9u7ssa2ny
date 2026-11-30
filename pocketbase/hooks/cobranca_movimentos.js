// pocketbase/hooks/cobranca_movimentos.js
// T-F4-004 (SPEC-4-002, onda 4) — O DINHEIRO DA AMOSTRA: pagamento, pendência, conciliação,
// crédito e reembolso.
//
// FORMAS DE PAGAMENTO (champion 30/11/2026 — consideração que corrigiu a regra):
//   BOLETO · CARTÃO DE CRÉDITO · PIX.  NUNCA dinheiro.
//   No BOLETO o caminho é outro: a Florus EMITE, o VENDEDOR envia ao cliente, o GESTOR confere o
//   extrato bancário e REGISTRA o pagamento. Quem confirma boleto é o GESTOR — o vendedor não vê
//   extrato. O pagamento confirmado LIBERA O ENVIO DA AMOSTRA.
//
// AS QUATRO DECISÕES DO CHAMPION (30/11/2026) — não se reinterpretam:
//   1. QUEM CONFIRMA O PAGAMENTO É O PRÓPRIO VENDEDOR (PIX e cartão). O comprovante é OPCIONAL.
//      No BOLETO é o gestor, porque ele é quem vê o extrato bancário.
//   2. O FINANCEIRO CONFERE NO SISTEMA DELE — o Skip registra; nenhuma integração se presume.
//   3. DIVERGÊNCIA: O PEDIDO ESPERA. Divergência abre pendência com dono e prazo; nada avança.
//   4. O DESCONTO É REGISTRADO NO SISTEMA e aplicado NO FECHAMENTO — não reescreve a proposta.
//
// O QUE ESTE HOOK NÃO FAZ: não envia mensagem ao cliente, não negocia, não fecha pedido, não
// calcula frete, não altera o documento da proposta, não apaga dinheiro.
//
// LIÇÕES APLICADAS (todas custaram uma task):
//   • UM HOOK POR ARQUIVO, tudo INLINE no handler (o JSVM não suporta função no topo).
//   • `findRecordsByFilter` com bind (`{:p}`) volta vazio no runtime do hook — filtro montado com
//     o valor embutido e aspa escapada.
//   • `e.next()` NÃO devolve os campos gravados — o número é guardado em variável ANTES.
//   • `catch` vazio transforma falha de leitura em "nenhum dado" — aqui a falha é DITA.
//   • Dinheiro não se compara com `===`: tolerância de 1 centavo.

routerAdd('GET', '/cobranca-dinheiro', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver o dinheiro da amostra.' })
  const papel = auth.get('role') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso ao dinheiro da amostra.' })
  }
  const veTudo = papel === 'gestor' || papel === 'admin'

  let cobrancaRecord = ''
  try {
    const q = e.request.url.query().get('cobranca')
    cobrancaRecord = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    cobrancaRecord = ''
  }
  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }
  // PERMISSÃO ANTES DE TUDO: quem não é dono não descobre dado financeiro alheio.
  const vendedorId = cob.getString('vendedor_id')
  if (!veTudo && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só pode ver o dinheiro das suas propostas.' })
  }

  // ---- quem pode o quê (lista configurada + alçada) ----
  let confirmadores = ['vendedor']
  let valorPadrao = 300
  try {
    const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
    valorPadrao = cfg.getFloat('valor_padrao') || 300
    const bruto = cfg.getString('confirmadores') || ''
    if (bruto) {
      const arr = JSON.parse(bruto)
      if (Array.isArray(arr) && arr.length > 0) confirmadores = arr
    }
  } catch (_) {
    confirmadores = ['vendedor']
  }
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  function pode(acao) {
    let al = null
    try {
      al = $app.findFirstRecordByData('matriz_alcadas', 'acao', acao)
    } catch (_) {
      al = null
    }
    if (!al) return false
    const minimo = al.getString('papel_minimo')
    if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) return false
    if (acao === 'confirmar_pagamento_amostra' && papel === 'vendedor') {
      return confirmadores.indexOf('vendedor') >= 0
    }
    return true
  }

  const ehDono = !!vendedorId && vendedorId === auth.id

  // ---- a linha do tempo do dinheiro ----
  let movimentos = []
  try {
    const cobSegura = String(cob.getString('cobranca_id')).replace(/'/g, "\\'")
    movimentos = $app.findRecordsByFilter(
      'movimentos_cobranca',
      "cobranca_id = '" + cobSegura + "'",
      '-created',
      200,
      0,
    )
  } catch (err) {
    // falha de leitura precisa APARECER (lição T-F4-002)
    return e.json(500, {
      error: 'Não consegui ler o histórico do dinheiro desta cobrança.',
      detalhe: String(err),
    })
  }

  const linha = []
  for (const m of movimentos) {
    linha.push({
      record_id: m.id,
      movimento_id: m.getString('movimento_id'),
      tipo: m.getString('tipo'),
      valor: m.getFloat('valor'),
      valor_cobrado: m.getFloat('valor_cobrado'),
      divergencia: m.getFloat('divergencia'),
      forma: m.getString('forma') || '',
      data_pagamento: String(m.getString('data_pagamento') || ''),
      dono_pendencia: m.getString('dono_pendencia') || '',
      prazo_em: String(m.getString('prazo_em') || ''),
      motivo: m.getString('motivo') || '',
      registrado_por: m.getString('registrado_por') || '',
      registrado_em: String(m.getString('registrado_em') || ''),
      estado_anterior: m.getString('estado_anterior') || '',
      estado_novo: m.getString('estado_novo') || '',
      tem_comprovante: !!m.getString('comprovante'),
      comprovante_ref: m.getString('comprovante_ref') || '',
    })
  }

  const valorCobrado = cob.getFloat('valor')
  const valorPago = cob.getFloat('valor_pago')
  const estado = cob.getString('estado') || 'observada'
  const divergencia = estado === 'pendente' ? Number((valorPago - valorCobrado).toFixed(2)) : 0

  return e.json(200, {
    cobranca: {
      record_id: cob.id,
      cobranca_id: cob.getString('cobranca_id'),
      proposta_id: cob.getString('proposta_id') || '',
      pedido_id: cob.getString('pedido_id') || '',
      aceite_id: cob.getString('aceite_id') || '',
      cliente_nome: cob.getString('cliente_nome') || '',
      vendedor_id: vendedorId || '',
      rodada: cob.getInt('rodada') || 1,
      valor: valorCobrado,
      valor_padrao: cob.getFloat('valor_padrao') || valorPadrao,
      valor_pago: valorPago,
      estado: estado,
      causa_isencao: cob.getString('causa_isencao') || '',
      regra_aplicada: cob.getString('regra_aplicada') || '',
      dono_pendencia: cob.getString('dono_pendencia') || '',
      prazo_em: String(cob.getString('prazo_em') || ''),
      pagamento_em: String(cob.getString('pagamento_em') || ''),
      forma_pagamento: cob.getString('forma_pagamento') || '',
      confirmado_por: cob.getString('confirmado_por') || '',
      tem_comprovante: !!cob.getString('comprovante'),
      internacional: cob.getBool('internacional'),
      frete_valor: cob.getFloat('frete_valor') || 0,
      frete_transportadora: cob.getString('frete_transportadora') || '',
      reembolso_previsto: cob.getBool('reembolso_previsto'),
      reembolso_forma: cob.getString('reembolso_forma') || '',
      reembolso_em: String(cob.getString('reembolso_em') || ''),
      divergencia: divergencia,
      boleto_emitido_em: String(cob.getString('boleto_emitido_em') || ''),
      boleto_vencimento: String(cob.getString('boleto_vencimento') || ''),
      boleto_linha: cob.getString('boleto_linha') || '',
      boleto_emitido_por: cob.getString('boleto_emitido_por') || '',
      boleto_enviado_em: String(cob.getString('boleto_enviado_em') || ''),
      envio_liberado: cob.getBool('envio_liberado'),
      envio_liberado_em: String(cob.getString('envio_liberado_em') || ''),
    },
    movimentos: linha,
    // a permissão é decidida AQUI, não na tela
    pode: {
      confirmar: pode('confirmar_pagamento_amostra') && (veTudo || ehDono),
      confirmar_boleto: veTudo,
      emitir_boleto: (veTudo || ehDono) && estado !== 'confirmada',
      abrir_pendencia: pode('registrar_pendencia_amostra') && (veTudo || ehDono),
      resolver_pendencia: pode('resolver_pendencia_amostra') && (veTudo || ehDono),
      conciliar: pode('conciliar_cobranca'),
      credito: pode('registrar_credito_amostra') && (veTudo || ehDono),
      reembolso: pode('registrar_reembolso_amostra') && (veTudo || ehDono),
    },
    eu_sou_confirmador: confirmadores.indexOf(papel) >= 0 || veTudo,
  })
})

// ================================================================ CONFIRMAR PAGAMENTO
// PIX e cartão: o vendedor confirma (decisão 1). BOLETO: só o gestor, que vê o extrato.
// Decisão 3: divergência = pendência, o pedido espera.
routerAdd('POST', '/cobranca/confirmar-pagamento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const atorEmail = auth.get('email') || ''

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const cobrancaRecord = String(body.cobranca || '').trim()
  const valorInformado = Number(body.valor)
  const forma = String(body.forma || '').trim()
  const dataPagamento = String(body.data_pagamento || '').trim()
  const comprovanteRef = String(body.comprovante_ref || '').trim()
  const motivoDivergencia = String(body.motivo || '').trim()

  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })
  if (isNaN(valorInformado) || valorInformado < 0) {
    return e.json(400, { error: 'Informe quanto entrou, em reais.' })
  }
  const FORMAS = ['pix', 'boleto', 'cartao_credito']
  if (!forma) return e.json(400, { error: 'Diga como o cliente pagou: PIX, boleto ou cartão.' })
  if (FORMAS.indexOf(forma) < 0) {
    return e.json(400, {
      error:
        'Forma de pagamento inválida: "' +
        forma +
        '". A Florus recebe por PIX, boleto ou cartão de crédito — não há pagamento em dinheiro.',
    })
  }
  // BOLETO É DO GESTOR: ele confere o extrato bancário e registra. O vendedor não vê extrato.
  if (forma === 'boleto' && papel === 'vendedor') {
    return e.json(403, {
      error:
        'Boleto quem registra é o gestor comercial: ele confere o pagamento no extrato bancário. ' +
        'O vendedor emite e envia o boleto, mas não confirma o pagamento.',
    })
  }

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'confirmar_pagamento_amostra')
  } catch (_) {
    al = null
  }
  if (!al) {
    return e.json(403, { error: 'A confirmação de pagamento não tem alçada cadastrada.' })
  }
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error: 'Seu papel (' + (papel || 'sem papel') + ') não permite confirmar pagamento.',
    })
  }
  // A lista configurada decide o vendedor (decisão 1: o próprio vendedor confirma PIX e cartão).
  if (papel === 'vendedor') {
    let confirmadores = ['vendedor']
    try {
      const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
      const arr = JSON.parse(cfg.getString('confirmadores') || '[]')
      if (Array.isArray(arr) && arr.length > 0) confirmadores = arr
    } catch (_) {
      confirmadores = ['vendedor']
    }
    if (confirmadores.indexOf('vendedor') < 0) {
      return e.json(403, {
        error: 'Quem confirma o pagamento da amostra está limitado ao gestor comercial.',
      })
    }
  }

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }

  // posse: o vendedor confirma o pagamento das PRÓPRIAS propostas
  const vendedorId = cob.getString('vendedor_id')
  if (papel === 'vendedor' && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só confirma o pagamento das suas próprias propostas.' })
  }

  const estadoAntes = cob.getString('estado') || 'observada'
  // já confirmada: idempotência — devolve o registro que existe, não um erro mudo
  if (
    estadoAntes === 'confirmada' ||
    estadoAntes === 'creditada' ||
    estadoAntes === 'reembolsada'
  ) {
    return e.json(409, {
      error:
        'Este pagamento já foi confirmado em ' +
        String(cob.getString('pagamento_em') || '').slice(0, 10) +
        ' por ' +
        (cob.getString('confirmado_por') || 'outro usuário') +
        '. Não se confirma duas vezes.',
      ja_confirmada: true,
      confirmado_por: cob.getString('confirmado_por') || '',
      pagamento_em: String(cob.getString('pagamento_em') || ''),
    })
  }
  // valor 0 (cortesia) não tem pagamento a confirmar
  if (cob.getFloat('valor') <= 0) {
    return e.json(400, {
      error:
        'Esta amostra não foi cobrada (' +
        (cob.getString('causa_isencao') || 'cortesia') +
        '), então não há pagamento a confirmar.',
    })
  }

  const valorCobrado = cob.getFloat('valor')
  const dif = Number((valorInformado - valorCobrado).toFixed(2))
  // tolerância de 1 centavo: dinheiro não se compara com igualdade exata
  const bate = Math.abs(dif) < 0.005

  if (!bate && motivoDivergencia.length < 10) {
    return e.json(400, {
      error:
        'O valor que entrou (R$ ' +
        valorInformado.toFixed(2) +
        ') não bate com o cobrado (R$ ' +
        valorCobrado.toFixed(2) +
        '). Isso abre uma pendência: escreva o motivo, com pelo menos 10 caracteres.',
    })
  }

  // número do movimento, conferido um a um (o filtro não é confiável no hook)
  let movNumero = ''
  try {
    const total = $app.countRecords('movimentos_cobranca')
    for (let i = 1; i <= 300 && !movNumero; i++) {
      const candidato = 'MOV-2026-' + String(total + i).padStart(4, '0')
      let existe = false
      try {
        $app.findFirstRecordByData('movimentos_cobranca', 'movimento_id', candidato)
        existe = true
      } catch (_) {
        existe = false
      }
      if (!existe) movNumero = candidato
    }
  } catch (_) {
    movNumero = ''
  }
  if (!movNumero) movNumero = 'MOV-2026-' + String(Date.now()).slice(-6)

  // ---- 1. o movimento: o ato fica registrado, com comprovante opcional ----
  const colMov = $app.findCollectionByNameOrId('movimentos_cobranca')
  const mov = new Record(colMov)
  mov.set('movimento_id', movNumero)
  mov.set('cobranca_id', cob.getString('cobranca_id'))
  mov.set('cobranca_record', cob.id)
  mov.set('aceite_id', cob.getString('aceite_id') || '')
  mov.set('proposta_id', cob.getString('proposta_id') || '')
  mov.set('pedido_id', cob.getString('pedido_id') || '')
  mov.set('cliente_nome', cob.getString('cliente_nome') || '')
  if (vendedorId) mov.set('vendedor_id', vendedorId)
  mov.set('tipo', 'pagamento')
  mov.set('valor', valorInformado)
  mov.set('valor_cobrado', valorCobrado)
  mov.set('divergencia', dif)
  mov.set('forma', forma)
  if (dataPagamento) mov.set('data_pagamento', dataPagamento)
  if (comprovanteRef) mov.set('comprovante_ref', comprovanteRef)
  mov.set('registrado_por', atorNome)
  mov.set('registrado_por_email', atorEmail)
  mov.set('registrado_em', new Date().toISOString())
  mov.set('estado_anterior', estadoAntes)
  mov.set('estado_novo', bate ? 'confirmada' : 'pendente')
  if (!bate) {
    mov.set('motivo', motivoDivergencia)
    mov.set('dono_pendencia', atorNome)
    mov.set('prazo_em', new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString())
  }
  // o comprovante anexado vem por upload (opcional; nunca bloqueia)
  try {
    const arqs = e.findUploadedFiles('comprovante')
    if (arqs && arqs.length > 0) mov.set('comprovante', arqs[0])
  } catch (_) {}

  try {
    $app.save(mov)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível registrar o pagamento. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  // ---- 2. a cobrança muda de estado ----
  cob.set('valor_pago', valorInformado)
  cob.set('forma_pagamento', forma)
  cob.set('pagamento_em', dataPagamento || new Date().toISOString())
  cob.set('confirmado_por', atorNome)
  cob.set('confirmado_por_email', atorEmail)
  if (bate) {
    cob.set('estado', 'confirmada')
    cob.set('dono_pendencia', '')
    cob.set('prazo_em', '')
    // PAGAMENTO CONFIRMADO LIBERA O ENVIO DA AMOSTRA (regra de 30/11/2026)
    cob.set('envio_liberado', true)
    cob.set('envio_liberado_em', new Date().toISOString())
  } else {
    cob.set('estado', 'pendente')
    cob.set('dono_pendencia', atorNome)
    cob.set('motivo', motivoDivergencia)
    cob.set('prazo_em', new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString())
  }
  try {
    const arqs2 = e.findUploadedFiles('comprovante')
    if (arqs2 && arqs2.length > 0) cob.set('comprovante', arqs2[0])
  } catch (_) {}
  try {
    $app.save(cob)
  } catch (err) {
    return e.json(500, {
      error:
        'O pagamento foi registrado, mas a cobrança não mudou de estado. Avise o gestor: nada foi perdido.',
      detalhe: String(err),
      movimento_id: movNumero,
    })
  }

  // ---- 3. a Trilha ----
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'confirmar_pagamento_amostra')
    ev.set('campo', 'estado')
    ev.set('antes', estadoAntes)
    ev.set('depois', bate ? 'confirmada' : 'pendente')
    ev.set(
      'motivo',
      bate
        ? 'Pagamento confirmado: R$ ' + valorInformado.toFixed(2) + ' via ' + forma
        : motivoDivergencia,
    )
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', cob.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('cobranca_movimentos: falha na Trilha: ' + String(err))
  }

  return e.json(200, {
    ok: true,
    movimento_id: movNumero,
    estado: bate ? 'confirmada' : 'pendente',
    divergencia: dif,
    pedido_espera: !bate,
    envio_liberado: bate,
    mensagem: bate
      ? 'Pagamento confirmado. O envio da amostra está liberado.'
      : 'Pagamento registrado com divergência de R$ ' +
        dif.toFixed(2) +
        '. O pedido fica esperando até a pendência ser resolvida.',
  })
})

// ================================================================ PENDÊNCIA (abrir / resolver)
routerAdd('POST', '/cobranca/pendencia', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const cobrancaRecord = String(body.cobranca || '').trim()
  const acao = String(body.acao || '').trim() // abrir | resolver
  const motivo = String(body.motivo || '').trim()
  const dono = String(body.dono || '').trim()
  const dias = Number(body.dias || 15)

  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })
  if (acao !== 'abrir' && acao !== 'resolver') {
    return e.json(400, { error: 'Ação inválida: use abrir ou resolver.' })
  }
  if (motivo.length < 10) {
    return e.json(400, { error: 'Escreva o motivo da pendência, com pelo menos 10 caracteres.' })
  }

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  const alcadaAcao = acao === 'abrir' ? 'registrar_pendencia_amostra' : 'resolver_pendencia_amostra'
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', alcadaAcao)
  } catch (_) {
    al = null
  }
  if (!al) return e.json(403, { error: 'Esta ação não tem alçada cadastrada (fail-closed).' })
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error: 'Seu papel (' + (papel || 'sem papel') + ') não permite ' + acao + ' pendência.',
    })
  }

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }
  const vendedorId = cob.getString('vendedor_id')
  if (papel === 'vendedor' && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só mexe nas pendências das suas próprias propostas.' })
  }

  const estadoAntes = cob.getString('estado') || 'observada'

  // transição válida, não livre
  if (acao === 'abrir') {
    if (estadoAntes === 'pendente') {
      return e.json(409, {
        error: 'Esta cobrança já está em pendência. Resolva a que existe antes de abrir outra.',
        ja_pendente: true,
      })
    }
    if (estadoAntes === 'creditada' || estadoAntes === 'reembolsada') {
      return e.json(409, {
        error: 'Esta cobrança já foi encerrada (' + estadoAntes + '). Não se abre pendência.',
      })
    }
  } else if (estadoAntes !== 'pendente') {
    return e.json(409, {
      error:
        'Só se resolve pendência de cobrança que está em pendência (esta está "' +
        estadoAntes +
        '").',
    })
  }

  let movNumero = ''
  try {
    const total = $app.countRecords('movimentos_cobranca')
    for (let i = 1; i <= 300 && !movNumero; i++) {
      const candidato = 'MOV-2026-' + String(total + i).padStart(4, '0')
      let existe = false
      try {
        $app.findFirstRecordByData('movimentos_cobranca', 'movimento_id', candidato)
        existe = true
      } catch (_) {
        existe = false
      }
      if (!existe) movNumero = candidato
    }
  } catch (_) {
    movNumero = ''
  }
  if (!movNumero) movNumero = 'MOV-2026-' + String(Date.now()).slice(-6)

  const colMov = $app.findCollectionByNameOrId('movimentos_cobranca')
  const mov = new Record(colMov)
  mov.set('movimento_id', movNumero)
  mov.set('cobranca_id', cob.getString('cobranca_id'))
  mov.set('cobranca_record', cob.id)
  mov.set('aceite_id', cob.getString('aceite_id') || '')
  mov.set('proposta_id', cob.getString('proposta_id') || '')
  mov.set('pedido_id', cob.getString('pedido_id') || '')
  mov.set('cliente_nome', cob.getString('cliente_nome') || '')
  if (vendedorId) mov.set('vendedor_id', vendedorId)
  mov.set('tipo', acao === 'abrir' ? 'pendencia' : 'resolucao')
  mov.set('valor', 0)
  mov.set('valor_cobrado', cob.getFloat('valor'))
  mov.set('registrado_por', atorNome)
  mov.set('registrado_por_email', auth.get('email') || '')
  mov.set('registrado_em', new Date().toISOString())
  mov.set('estado_anterior', estadoAntes)
  mov.set('estado_novo', acao === 'abrir' ? 'pendente' : 'confirmada')
  mov.set('motivo', motivo)
  if (acao === 'abrir') {
    mov.set('dono_pendencia', dono || atorNome)
    mov.set('prazo_em', new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString())
  }
  try {
    $app.save(mov)
  } catch (err) {
    return e.json(500, { error: 'Não foi possível registrar o movimento.', detalhe: String(err) })
  }

  if (acao === 'abrir') {
    cob.set('estado', 'pendente')
    cob.set('dono_pendencia', dono || atorNome)
    cob.set('prazo_em', new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString())
    cob.set('motivo', motivo)
  } else {
    // resolver devolve ao estado que o dinheiro permite: se o pago fecha com o devido, confirma;
    // senão, volta a observada (a conta ainda não fechou).
    const pago = cob.getFloat('valor_pago')
    const devido = cob.getFloat('valor')
    const fecha = devido > 0 && Math.abs(pago - devido) < 0.005
    cob.set('estado', fecha ? 'confirmada' : 'observada')
    cob.set('dono_pendencia', '')
    cob.set('prazo_em', '')
    cob.set('motivo', motivo)
    if (fecha) {
      cob.set('envio_liberado', true)
      cob.set('envio_liberado_em', new Date().toISOString())
    }
  }
  try {
    $app.save(cob)
  } catch (err) {
    return e.json(500, {
      error: 'O movimento foi registrado, mas a cobrança não mudou. Avise o gestor.',
      detalhe: String(err),
    })
  }

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', acao === 'abrir' ? 'registrar_pendencia_amostra' : 'resolver_pendencia_amostra')
    ev.set('campo', 'estado')
    ev.set('antes', estadoAntes)
    ev.set('depois', cob.getString('estado'))
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', cob.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('cobranca_movimentos: falha na Trilha (pendência): ' + String(err))
  }

  return e.json(200, {
    ok: true,
    movimento_id: movNumero,
    estado: cob.getString('estado'),
    mensagem:
      acao === 'abrir'
        ? 'Pendência aberta. O pedido espera até ela ser resolvida.'
        : 'Pendência resolvida.',
  })
})

// ================================================================ CRÉDITO E REEMBOLSO
// Decisão 4: o desconto é registrado NO SISTEMA e aplicado NO FECHAMENTO — a proposta não é
// reescrita. Aqui se registra o direito; o abatimento acontece no fechamento, por quem fecha.
routerAdd('POST', '/cobranca/credito-reembolso', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const cobrancaRecord = String(body.cobranca || '').trim()
  const tipo = String(body.tipo || '').trim() // credito | reembolso
  const motivo = String(body.motivo || '').trim()
  const valor = Number(body.valor)

  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })
  if (tipo !== 'credito' && tipo !== 'reembolso') {
    return e.json(400, { error: 'Tipo inválido: use credito ou reembolso.' })
  }
  if (motivo.length < 10) {
    return e.json(400, {
      error: 'Para registrar ' + tipo + ' é preciso o motivo, com pelo menos 10 caracteres.',
    })
  }

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  const alcadaAcao =
    tipo === 'credito' ? 'registrar_credito_amostra' : 'registrar_reembolso_amostra'
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', alcadaAcao)
  } catch (_) {
    al = null
  }
  if (!al) return e.json(403, { error: 'Esta ação não tem alçada cadastrada (fail-closed).' })
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    // tentativa fica na Trilha — ninguém mexe em crédito e fica invisível
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', alcadaAcao)
      ev.set('campo', 'valor')
      ev.set('antes', '')
      ev.set('depois', String(valor))
      ev.set('motivo', 'Tentativa sem autorização: ' + motivo)
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', '')
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Registrar ' +
        tipo +
        ' exige aprovação do gestor comercial (admin). O vendedor não tem essa autorização.',
    })
  }

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }
  if (!cob) return e.json(404, { error: 'Cobrança não encontrada.' })

  const estadoAntes = cob.getString('estado') || 'observada'
  if (estadoAntes === 'reembolsada') {
    return e.json(409, {
      error:
        'Esta cobrança já foi reembolsada em ' +
        String(cob.getString('reembolso_em') || '').slice(0, 10) +
        '.',
      ja_reembolsada: true,
    })
  }
  if (tipo === 'reembolso' && estadoAntes !== 'confirmada' && estadoAntes !== 'creditada') {
    return e.json(409, {
      error:
        'Só se reembolsa cobrança com pagamento confirmado (esta está "' +
        estadoAntes +
        '"). Confirme o pagamento primeiro.',
    })
  }

  const valorRef = cob.getFloat('valor')
  const valorMov = isNaN(valor) || valor <= 0 ? valorRef : valor

  let movNumero = ''
  try {
    const total = $app.countRecords('movimentos_cobranca')
    for (let i = 1; i <= 300 && !movNumero; i++) {
      const candidato = 'MOV-2026-' + String(total + i).padStart(4, '0')
      let existe = false
      try {
        $app.findFirstRecordByData('movimentos_cobranca', 'movimento_id', candidato)
        existe = true
      } catch (_) {
        existe = false
      }
      if (!existe) movNumero = candidato
    }
  } catch (_) {
    movNumero = ''
  }
  if (!movNumero) movNumero = 'MOV-2026-' + String(Date.now()).slice(-6)

  const colMov = $app.findCollectionByNameOrId('movimentos_cobranca')
  const mov = new Record(colMov)
  mov.set('movimento_id', movNumero)
  mov.set('cobranca_id', cob.getString('cobranca_id'))
  mov.set('cobranca_record', cob.id)
  mov.set('aceite_id', cob.getString('aceite_id') || '')
  mov.set('proposta_id', cob.getString('proposta_id') || '')
  mov.set('pedido_id', cob.getString('pedido_id') || '')
  mov.set('cliente_nome', cob.getString('cliente_nome') || '')
  const vendedorId2 = cob.getString('vendedor_id')
  if (vendedorId2) mov.set('vendedor_id', vendedorId2)
  mov.set('tipo', tipo)
  mov.set('valor', valorMov)
  mov.set('valor_cobrado', valorRef)
  mov.set('registrado_por', atorNome)
  mov.set('registrado_por_email', auth.get('email') || '')
  mov.set('registrado_em', new Date().toISOString())
  mov.set('estado_anterior', estadoAntes)
  mov.set('estado_novo', tipo === 'reembolso' ? 'reembolsada' : 'creditada')
  mov.set('motivo', motivo)
  try {
    $app.save(mov)
  } catch (err) {
    return e.json(500, { error: 'Não foi possível registrar o movimento.', detalhe: String(err) })
  }

  // o registro ORIGINAL é preservado: valor, valor_pago, data de pagamento e quem confirmou
  // continuam legíveis. Só se acrescenta o desfecho.
  if (tipo === 'reembolso') {
    cob.set('estado', 'reembolsada')
    cob.set('reembolso_previsto', true)
    cob.set('reembolso_forma', 'desconto_no_projeto')
    cob.set('reembolso_em', new Date().toISOString())
    cob.set('reembolso_registrado_por', atorNome)
  } else {
    cob.set('estado', 'creditada')
    cob.set('reembolso_previsto', true)
    cob.set('reembolso_forma', 'desconto_no_projeto')
  }
  try {
    $app.save(cob)
  } catch (err) {
    return e.json(500, {
      error: 'O movimento foi registrado, mas a cobrança não mudou. Avise o gestor.',
      detalhe: String(err),
    })
  }

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', alcadaAcao)
    ev.set('campo', 'estado')
    ev.set('antes', estadoAntes)
    ev.set('depois', tipo === 'reembolso' ? 'reembolsada' : 'creditada')
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', cob.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('cobranca_movimentos: falha na Trilha (crédito/reembolso): ' + String(err))
  }

  return e.json(200, {
    ok: true,
    movimento_id: movNumero,
    estado: cob.getString('estado'),
    valor: valorMov,
    mensagem:
      tipo === 'reembolso'
        ? 'Reembolso registrado. Os R$ ' +
          valorMov.toFixed(2) +
          ' entram como desconto no fechamento do projeto.'
        : 'Crédito registrado. Os R$ ' +
          valorMov.toFixed(2) +
          ' entram como desconto no fechamento do projeto.',
  })
})

// ================================================================ BOLETO — EMITIR (vendedor)
// Caminho ditado pelo champion em 30/11/2026: "a Florus tem que gerar esse boleto, o vendedor
// envia para o cliente, o Gestor encontra o pagamento no extrato bancário e o Gestor registra o
// pagamento na conta do cliente, liberando o envio da Amostra".
// Aqui o VENDEDOR (dono da proposta) registra a emissão e o envio do boleto. O pagamento NÃO é
// confirmado por aqui: quem confere o extrato e confirma é o gestor.
routerAdd('POST', '/cobranca/emitir-boleto', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso ao boleto da amostra.' })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const cobrancaRecord = String(body.cobranca || '').trim()
  const vencimento = String(body.vencimento || '').trim()
  const linha = String(body.linha || '').trim()
  const jaEnviado = body.enviado === true || String(body.enviado || '') === 'true'

  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }
  const vendedorId = cob.getString('vendedor_id')
  if (papel === 'vendedor' && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só emite boleto das suas próprias propostas.' })
  }
  if (cob.getFloat('valor') <= 0) {
    return e.json(400, { error: 'Esta amostra não foi cobrada, então não há boleto a emitir.' })
  }
  const estado = cob.getString('estado') || 'observada'
  if (estado === 'confirmada' || estado === 'creditada' || estado === 'reembolsada') {
    return e.json(409, {
      error: 'O pagamento desta amostra já está resolvido (' + estado + ').',
      ja_resolvida: true,
    })
  }

  cob.set('forma_pagamento', 'boleto')
  if (!cob.getString('boleto_emitido_em')) {
    cob.set('boleto_emitido_em', new Date().toISOString())
    cob.set('boleto_emitido_por', atorNome)
  }
  if (vencimento) cob.set('boleto_vencimento', vencimento)
  if (linha) cob.set('boleto_linha', linha)
  if (jaEnviado) cob.set('boleto_enviado_em', new Date().toISOString())
  try {
    $app.save(cob)
  } catch (err) {
    return e.json(500, { error: 'Não foi possível registrar o boleto.', detalhe: String(err) })
  }

  // o ato fica no livro do dinheiro: emitir boleto também é movimento
  let movNumero = ''
  try {
    const total = $app.countRecords('movimentos_cobranca')
    for (let i = 1; i <= 300 && !movNumero; i++) {
      const candidato = 'MOV-2026-' + String(total + i).padStart(4, '0')
      let existe = false
      try {
        $app.findFirstRecordByData('movimentos_cobranca', 'movimento_id', candidato)
        existe = true
      } catch (_) {
        existe = false
      }
      if (!existe) movNumero = candidato
    }
  } catch (_) {
    movNumero = ''
  }
  if (!movNumero) movNumero = 'MOV-2026-' + String(Date.now()).slice(-6)

  try {
    const colMov = $app.findCollectionByNameOrId('movimentos_cobranca')
    const mov = new Record(colMov)
    mov.set('movimento_id', movNumero)
    mov.set('cobranca_id', cob.getString('cobranca_id'))
    mov.set('cobranca_record', cob.id)
    mov.set('aceite_id', cob.getString('aceite_id') || '')
    mov.set('proposta_id', cob.getString('proposta_id') || '')
    mov.set('pedido_id', cob.getString('pedido_id') || '')
    mov.set('cliente_nome', cob.getString('cliente_nome') || '')
    if (vendedorId) mov.set('vendedor_id', vendedorId)
    mov.set('tipo', 'boleto')
    mov.set('valor', cob.getFloat('valor'))
    mov.set('valor_cobrado', cob.getFloat('valor'))
    mov.set('forma', 'boleto')
    if (vencimento) mov.set('data_pagamento', vencimento)
    mov.set('registrado_por', atorNome)
    mov.set('registrado_por_email', auth.get('email') || '')
    mov.set('registrado_em', new Date().toISOString())
    mov.set('estado_anterior', estado)
    mov.set('estado_novo', estado)
    mov.set(
      'motivo',
      (jaEnviado ? 'Boleto emitido e enviado ao cliente' : 'Boleto emitido') +
        (linha ? ' — linha ' + linha : ''),
    )
    $app.save(mov)
  } catch (err) {
    console.error('cobranca_movimentos: falha ao registrar boleto: ' + String(err))
  }

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'emitir_boleto_amostra')
    ev.set('campo', 'boleto_emitido_em')
    ev.set('antes', '')
    ev.set('depois', new Date().toISOString())
    ev.set('motivo', linha || 'Boleto da amostra')
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', cob.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('cobranca_movimentos: falha na Trilha (boleto): ' + String(err))
  }

  return e.json(200, {
    ok: true,
    movimento_id: movNumero,
    boleto_emitido_em: String(cob.getString('boleto_emitido_em') || ''),
    mensagem: jaEnviado
      ? 'Boleto registrado como enviado ao cliente. Quando o gestor confirmar o pagamento no extrato, a amostra é liberada.'
      : 'Boleto registrado como emitido. Depois de enviar ao cliente, marque o envio.',
  })
})

// ================================================================ ENVIO DA AMOSTRA (libera?)
// A regra de 30/11: o pagamento confirmado LIBERA O ENVIO DA AMOSTRA. Esta rota só DIZ se pode —
// não dispara logística (fora do escopo desta task).
routerAdd('GET', '/cobranca/envio-amostra', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso.' })
  }
  let cobrancaRecord = ''
  try {
    const q = e.request.url.query().get('cobranca')
    cobrancaRecord = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    cobrancaRecord = ''
  }
  if (!cobrancaRecord) return e.json(400, { error: 'Informe a cobrança.' })
  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaRecord)
  } catch (_) {
    return e.json(404, { error: 'Cobrança não encontrada.' })
  }
  const veTudo = papel === 'gestor' || papel === 'admin'
  const vendedorId = cob.getString('vendedor_id')
  if (!veTudo && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só vê o envio das suas propostas.' })
  }
  const estado = cob.getString('estado') || 'observada'
  const liberado =
    !!cob.getBool('envio_liberado') || estado === 'confirmada' || estado === 'creditada'
  let motivo = ''
  if (!liberado) {
    motivo =
      estado === 'pendente'
        ? 'O pedido espera: a pendência de pagamento precisa ser resolvida.'
        : estado === 'reembolsada'
          ? 'Cobrança reembolsada — verifique com o gestor antes de enviar.'
          : 'O envio da amostra é liberado quando o pagamento é confirmado.'
  }
  return e.json(200, {
    liberado: liberado,
    estado: estado,
    motivo: motivo,
    liberado_em: String(cob.getString('envio_liberado_em') || ''),
    forma_pagamento: cob.getString('forma_pagamento') || '',
    boleto_emitido_em: String(cob.getString('boleto_emitido_em') || ''),
  })
})

// ================================================================ CONCILIAÇÃO (leitura, gestor/admin)
// Decisão 2: o Financeiro confere no sistema dele. O que esta rota entrega é a LISTA do que o
// Skip tem, para a conferência lado a lado — não é importação, não é baixa automática.
routerAdd('GET', '/conciliacao-amostras', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'conciliar_cobranca')
  } catch (_) {
    al = null
  }
  const minimo = al ? al.getString('papel_minimo') : 'gestor'
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error: 'A conciliação das amostras é do gestor comercial (e do admin).',
    })
  }

  let cobrancas = []
  try {
    cobrancas = $app.findRecordsByFilter('cobrancas', 'valor > 0', '-created', 500, 0)
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler as cobranças para conciliar.',
      detalhe: String(err),
    })
  }

  const itens = []
  const porEstado = { observada: 0, confirmada: 0, pendente: 0, creditada: 0, reembolsada: 0 }
  let valorObservado = 0
  let valorConfirmado = 0
  let valorEmPendencia = 0

  for (const c of cobrancas) {
    const cliente = String(c.getString('cliente_nome') || '')
    const pedido = String(c.getString('pedido_id') || '')
    // pedido/cliente de ensaio nunca aparece na conciliação do champion
    const cu = cliente.toUpperCase()
    const pu = pedido.toUpperCase()
    if (
      cu.indexOf('PROVA') === 0 ||
      cu.indexOf('ENSAIO') >= 0 ||
      cu.indexOf('TESTE') === 0 ||
      pu.indexOf('PROVA') === 0
    ) {
      continue
    }
    const est = c.getString('estado') || 'observada'
    if (porEstado[est] === undefined) porEstado[est] = 0
    porEstado[est]++
    const v = c.getFloat('valor')
    if (est === 'observada') valorObservado += v
    if (est === 'confirmada' || est === 'creditada') {
      valorConfirmado += c.getFloat('valor_pago') || v
    }
    if (est === 'pendente') valorEmPendencia += Math.abs((c.getFloat('valor_pago') || 0) - v)

    let temComprovante = false
    try {
      const cobSeg = String(c.getString('cobranca_id')).replace(/'/g, "\\'")
      const movs = $app.findRecordsByFilter(
        'movimentos_cobranca',
        "cobranca_id = '" + cobSeg + "'",
        '-created',
        50,
        0,
      )
      for (const m of movs) {
        if (m.getString('comprovante')) temComprovante = true
      }
    } catch (_) {}

    itens.push({
      record_id: c.id,
      cobranca_id: c.getString('cobranca_id'),
      proposta_id: c.getString('proposta_id') || '',
      pedido_id: pedido,
      cliente_nome: cliente,
      rodada: c.getInt('rodada') || 1,
      valor: v,
      valor_pago: c.getFloat('valor_pago'),
      estado: est,
      dono_pendencia: c.getString('dono_pendencia') || '',
      prazo_em: String(c.getString('prazo_em') || ''),
      pagamento_em: String(c.getString('pagamento_em') || ''),
      confirmado_por: c.getString('confirmado_por') || '',
      tem_comprovante: temComprovante || !!c.getString('comprovante'),
      reembolso_previsto: c.getBool('reembolso_previsto'),
      reembolso_forma: c.getString('reembolso_forma') || '',
      forma_pagamento: c.getString('forma_pagamento') || '',
      boleto_emitido_em: String(c.getString('boleto_emitido_em') || ''),
    })
  }

  return e.json(200, {
    total: itens.length,
    por_estado: porEstado,
    valor_observado: Number(valorObservado.toFixed(2)),
    valor_confirmado: Number(valorConfirmado.toFixed(2)),
    valor_em_pendencia: Number(valorEmPendencia.toFixed(2)),
    fonte_financeiro: 'Sistema do Financeiro (conferência externa — decisão de 30/11/2026)',
    itens: itens,
  })
})
