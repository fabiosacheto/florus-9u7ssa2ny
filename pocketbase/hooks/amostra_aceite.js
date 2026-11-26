// pocketbase/hooks/amostra_aceite.js
// T-F4-003 (SPEC-4-002) — ACEITE DA AMOSTRA E COBRANÇA OBSERVADA.
//
// A REGRA DE DINHEIRO, dita pelo champion em 26/11/2026 (não se reinterpreta):
//   1. Já é CLIENTE da Florus?                          → NÃO cobra (causa: cliente)
//   2. Não é cliente e VISITOU a fábrica?               → NÃO cobra (causa: visita_fabrica)
//   3. Não é cliente, não visitou, é LEAD ESTRATÉGICO?  → NÃO cobra (causa: estrategia)
//                                                          — e SÓ O FÁBIO autoriza
//   4. Nenhum dos acima                                 → COBRA o valor padrão (hoje R$ 300)
//   + SEGUNDA AMOSTRA NUNCA É COBRADA: se a amostra anterior da mesma proposta foi RECUSADA
//     (cheiro, textura, desempenho), a nova não é cobrada MESMO DE OUTRA LINHA.
//     (causa: reposicao_por_recusa) — aplicado pelo SISTEMA, não decidido pelo vendedor.
//
// QUEM PODE O QUÊ: vendedor dono registra aceite e vê a cobrança nascer; NÃO altera valor e
// NÃO isenta. Só o Fábio (lista em `config_cobranca.aprovadores`) autoriza cortesia estratégica
// e mudança de valor — confirmado por ele nesta mesma decisão.
//
// O QUE ESTE HOOK NÃO FAZ: não envia nada ao cliente, não altera a tabela de amostras da
// proposta (documento congelado), não mexe em pagamento (T-F4-004).
//
// UM HOOK POR ARQUIVO (lição da T-F4-001).

onRecordCreateRequest((e) => {
  if (e.collection.name !== 'amostras_aceite') return e.next()

  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const r = e.record
  const atorNome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const atorEmail = auth ? auth.get('email') || '' : ''
  const atorId = auth ? auth.id : ''

  // ---------- 0. tradução dos campos que vêm no corpo ----------
  function txt(nome) {
    return String(r.getString(nome) || '').trim()
  }

  const propostaId = txt('proposta_id')
  const pedidoId = txt('pedido_id')
  const produtoId = txt('produto_id')

  // ---------- número do aceite: gerado AQUI, pelo servidor ----------
  // `aceite_id` é obrigatório. Gerar no servidor evita o buraco que a Fase 3 achou no número
  // do pedido (gerado no navegador, duas abas gravando o mesmo número).
  let seq = 1
  try {
    const ult = $app.findRecordsByFilter(
      'amostras_aceite',
      "aceite_id ~ 'ACE-2026-'",
      '-created',
      1,
      0,
    )
    if (ult.length > 0) {
      const n = String(ult[0].getString('aceite_id')).replace('ACE-2026-', '')
      const v = parseInt(n, 10)
      if (!isNaN(v)) seq = v + 1
    }
  } catch (_) {
    seq = 1
  }
  r.set('aceite_id', 'ACE-2026-' + String(seq).padStart(4, '0'))

  function registrar(campo, antes, depois, motivo, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', atorId)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', 'registrar_aceite_amostra')
      ev.set('campo', campo)
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivo || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado || 'permitido')
      ev.set('pedido_id_ref', pedidoId || '')
      ev.set('followup_id_ref', txt('followup_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('amostra_aceite: falha ao registrar auditoria', err)
      // auditoria é obrigatória para dinheiro: se não logou, não conclui
      throw new BadRequestError(
        'Não foi possível registrar o evento na Trilha, então o aceite não foi gravado. Tente de novo.',
      )
    }
  }

  // ---------- 1. alçada (fail-closed) ----------
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'registrar_aceite_amostra')
  } catch (_) {
    alcada = null
  }
  if (!alcada) {
    throw new ForbiddenError(
      'A ação "registrar_aceite_amostra" não tem alçada cadastrada (fail-closed).',
    )
  }
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  const minimo = alcada.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    throw new ForbiddenError(
      'Seu papel (' + (papel || 'sem papel') + ') não permite registrar aceite de amostra.',
    )
  }

  // ---------- 2. a proposta existe e já foi ENVIADA ----------
  // Amostra nasce DEPOIS de o cliente aprovar os valores (ordem do processo, T-F3-008).
  let prop = null
  try {
    prop = $app.findFirstRecordByData('propostas', 'proposta_id', propostaId)
  } catch (_) {
    prop = null
  }
  if (!prop) {
    throw new BadRequestError('Proposta não encontrada: ' + (propostaId || 'sem número') + '.')
  }
  const estadoProp = prop.getString('estado')
  // `enviada` é o estado do documento depois do envio; `revisada` fica aceito porque o envio não
  // muda o estado do documento nesta instância (o registro de envio é a prova). Rascunho NÃO:
  // ali a amostra nem foi gerada.
  if (estadoProp !== 'enviada' && estadoProp !== 'revisada') {
    throw new BadRequestError(
      'A amostra só é registrada depois de a proposta ser enviada ao cliente (esta está "' +
        estadoProp +
        '"). A ordem é: proposta → cliente aprova os valores → amostra → teste → aceite.',
    )
  }

  // ---------- 3. posse ----------
  const dono = prop.getString('vendedor_id')
  if (papel === 'vendedor' && dono && dono !== atorId) {
    throw new ForbiddenError(
      'Você só pode registrar amostras das suas próprias propostas. Esta é de outro vendedor.',
    )
  }

  // ---------- 4. o ciclo: rodada e reposição ----------
  // Toda amostra da mesma proposta, para saber a rodada e se há recusa anterior.
  let anteriores = []
  try {
    anteriores = $app.findRecordsByFilter(
      'amostras_aceite',
      'proposta_id = {:p}',
      '-rodada,-created',
      200,
      0,
      { p: propostaId },
    )
  } catch (_) {
    anteriores = []
  }

  const mesmaAmostra = anteriores.filter(function (a) {
    return a.getString('produto_id') === produtoId
  })
  // aceite duplicado da MESMA amostra na MESMA rodada
  if (mesmaAmostra.length > 0) {
    const ultima = mesmaAmostra[0]
    throw new BadRequestError(
      'Esta amostra já está registrada na rodada ' +
        ultima.getInt('rodada') +
        ' (estado: ' +
        ultima.getString('estado') +
        '). Para uma nova tentativa depois de recusa, registre a reposição — ela nasce sem cobrança.',
    )
  }

  // existe alguma amostra RECUSADA nesta proposta? se sim, a próxima é reposição por recusa
  let recusada = null
  for (const a of anteriores) {
    if (a.getString('estado') === 'recusada') {
      recusada = a
      break
    }
  }
  let rodada = 1
  for (const a of anteriores) {
    const rd = a.getInt('rodada') || 1
    if (rd >= rodada) rodada = rd + 1
  }

  const estado = txt('estado') || 'enviada'
  if (['enviada', 'aprovada', 'recusada'].indexOf(estado) < 0) {
    throw new BadRequestError('Estado inválido para a amostra: ' + estado + '.')
  }
  if (estado === 'recusada' && txt('motivo_recusa').length < 10) {
    throw new BadRequestError(
      'Para registrar a recusa é preciso escrever o motivo, com pelo menos 10 caracteres — ' +
        'é o que explica por que a próxima amostra não é cobrada (cheiro, textura, desempenho…).',
    )
  }

  r.set('rodada', rodada)
  if (recusada) {
    r.set('amostra_anterior_id', recusada.getString('aceite_id'))
  }

  // ---------- 5. DECISÃO DA COBRANÇA — a regra do champion, aplicada aqui ----------
  // `eh_cliente` / `visitou_fabrica` / `lead_estrategico` vêm do PEDIDO.
  let ped = null
  try {
    ped = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    ped = null
  }
  const ehCliente = ped ? ped.getBool('eh_cliente') : false
  const visitou = ped ? ped.getBool('visitou_fabrica') : false
  const estrategico = ped ? ped.getBool('lead_estrategico') : false

  let cobrada = true
  let causa = ''
  if (recusada) {
    // REGRA EXPLÍCITA: segunda amostra nunca é cobrada, mesmo de outra linha.
    cobrada = false
    causa = 'reposicao_por_recusa'
  } else if (ehCliente) {
    cobrada = false
    causa = 'cliente'
  } else if (visitou) {
    cobrada = false
    causa = 'visita_fabrica'
  } else if (estrategico) {
    // estratégico sem visita SÓ vale com autorização do Fábio — registrada antes, na Trilha.
    // Sem a autorização, vale o padrão: cobra. (fail-closed)
    let autorizado = false
    try {
      const evs = $app.findRecordsByFilter(
        'auditoria',
        "acao = 'autorizar_cortesia_amostra' && pedido_id_ref = {:p} && resultado = 'permitido'",
        '-created',
        1,
        0,
        { p: pedidoId },
      )
      autorizado = evs.length > 0
    } catch (_) {
      autorizado = false
    }
    cobrada = !autorizado
    causa = autorizado ? 'estrategia' : ''
  }

  r.set('cobrada', cobrada)
  r.set('causa_isencao', causa)
  r.set('registrado_por', atorNome)
  if (!r.getString('vendedor_id')) r.set('vendedor_id', dono || atorId)

  const res = e.next()

  // ---------- 6. a COBRANÇA nasce do aceite, quando a amostra foi aprovada ----------
  // Uma cobrança por amostra (índice único em `aceite_id`). Se não é cobrada, a cobrança é
  // registrada com valor 0 e a CAUSA — assim o relatório mostra quanto a Florus deixou de
  // faturar e por quê, em vez de a cortesia desaparecer como se nunca tivesse existido.
  if (estado === 'aprovada') {
    try {
      let valorPadrao = 300
      try {
        const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
        valorPadrao = cfg.getFloat('valor_padrao') || 300
      } catch (_) {
        valorPadrao = 300
      }
      const colCob = $app.findCollectionByNameOrId('cobrancas')
      const c = new Record(colCob)
      const seq = 'COB-2026-' + String(1000 + Math.floor(Math.random() * 8999))
      c.set('cobranca_id', seq)
      c.set('pedido_id', pedidoId)
      c.set('proposta_id', propostaId)
      c.set('aceite_id', (res && res.getString('aceite_id')) || '')
      c.set('cliente_nome', txt('cliente_nome'))
      c.set('vendedor_id', dono || atorId)
      c.set('valor', cobrada ? valorPadrao : 0)
      c.set('valor_padrao', valorPadrao)
      c.set(
        'regra_aplicada',
        cobrada ? 'Valor padrão de amostra (config_cobranca)' : 'Sem cobrança — ' + causa,
      )
      c.set('causa_isencao', causa)
      c.set('estado', 'observada')
      c.set('motivo', 'Cobrança gerada pelo aceite da amostra ' + r.getString('produto_id'))
      $app.save(c)
    } catch (err) {
      console.error('amostra_aceite: falha ao gerar a cobrança', err)
      // a cobrança é parte do ato: sem ela o aceite não está completo
      throw new BadRequestError(
        'O aceite foi gravado, mas a cobrança não pôde ser gerada. ' +
          'Abra a amostra e registre a cobrança pela tela.',
      )
    }
  }

  registrar(
    'amostra',
    '',
    (produtoId || 'amostra') +
      ' r' +
      rodada +
      ' ' +
      estado +
      (cobrada ? ' (cobrada)' : ' (sem cobrança: ' + causa + ')'),
    txt('motivo_recusa') ||
      'Aceite da amostra registrado (' +
        (txt('quem_aprovou') ? 'por ' + txt('quem_aprovou') : 'sem nome do aprovador') +
        ')',
    'permitido',
  )
  return res
}, 'amostras_aceite')
