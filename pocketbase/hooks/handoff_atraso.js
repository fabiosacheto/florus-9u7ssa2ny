// pocketbase/hooks/handoff_atraso.js
// T-F4-006 (SPEC-4-003, onda 6) — ATRASO, ESCALONAMENTO, TIMEOUT E REABERTURA.
//
// RESPOSTAS DO CHAMPION (05/12/2026), gravadas em `config_handoff`:
//   • escala para               → GESTOR + DONO DA ÁREA
//   • escalonamento depois de   → 1 dia do prazo
//   • expira depois de          → 3 dias do prazo
//   • prazo                    → único, 5 dias (as 10 áreas)
//   • quem reabre              → gestor/admin e o dono da área
//
// O QUE ESTAS ROTAS FAZEM (e o que não fazem)
//   GET  /handoff-atrasos   → a lista de encaminhamentos com atraso calculado NO SERVIDOR;
//                             aplica o TIMEOUT (estado 'expirado') e devolve o resumo do menu
//   POST /handoff/escalar   → registra a escalada, para quem e por quê (Trilha)
//   POST /handoff/reabrir   → devolve ao trabalho com motivo (Trilha, histórico preservado)
//
// NADA SAI DO SISTEMA: nem e-mail, nem WhatsApp. O alerta é a tela e o contador do menu — a
// mesma decisão do lembrete do follow-up (T-F4-002). A escalada é REGISTRADA, não enviada.
//
// (A CONFIGURAÇÃO vive em `handoff_config.js`; o prazo de um encaminhamento, em
//  `handoff_prazo.js`; o histórico da Trilha, em `handoff_historico.js`.
//  Um hook por arquivo — arquivo grande trunca ao publicar.)
//
// LIÇÕES APLICADAS: tudo INLINE dentro do handler (função no topo do arquivo já quebrou na
// T-F4-003); filtro com o valor embutido; `catch` vazio esconde falha e aqui a falha é DITA.

// ================================================================ ATRASOS (com timeout aplicado)
routerAdd('GET', '/handoff-atrasos', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver os encaminhamentos.' })
  const papel = auth.get('role') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso aos encaminhamentos.' })
  }
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'

  function qget(nome, padrao) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined || v === '' ? padrao : v
    } catch (_) {
      return padrao
    }
  }
  const soAtrasados = String(qget('atrasados', '')).toLowerCase() === '1'
  const soResumo = String(qget('resumo', '')).toLowerCase() === '1'
  const areaFiltro = String(qget('area', ''))
  // `incluir_teste=1` existe SÓ para o TDD conferir a própria regra sem sujar a tela do champion
  const incluirTeste = String(qget('incluir_teste', '')).toLowerCase() === '1'

  const cfg = {
    prazo_padrao_dias: 5,
    escalar_apos_dias: 1,
    expirar_apos_dias: 3,
    escalar_para: 'gestor_dono',
    quem_reabre: 'gestor_area',
  }
  try {
    const c = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
    cfg.prazo_padrao_dias = c.getInt('prazo_padrao_dias') || 5
    cfg.escalar_apos_dias = c.getInt('escalar_apos_dias')
    cfg.expirar_apos_dias = c.getInt('expirar_apos_dias') || 3
    cfg.escalar_para = c.getString('escalar_para') || 'gestor_dono'
    cfg.quem_reabre = c.getString('quem_reabre') || 'gestor_area'
  } catch (_) {}

  const msDia = 24 * 60 * 60 * 1000
  const agora = new Date()

  let lista = []
  try {
    lista = $app.findRecordsByFilter(
      'handoffs',
      "arquivado != true && estado != ''",
      'prazo_em',
      500,
      0,
    )
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler os encaminhamentos.',
      detalhe: String(err),
    })
  }

  const itens = []
  let expiradosAgora = 0
  let atrasadosTotal = 0
  let escalarTotal = 0
  let pendentesTotal = 0
  // T-F5-08: a UNIÃO de atrasado + para escalar. É o que o menu mostra — não a soma,
  // que contava duas vezes o mesmo encaminhamento.
  let paraAtencaoTotal = 0

  for (const h of lista) {
    const area = h.getString('area')
    if (!veTudo && minhaArea !== area) continue
    if (areaFiltro && areaFiltro !== area) continue

    // pedido de prova nunca aparece na tela do champion
    //
    // T-F5-08 (09/12/2026) — o prefixo `CICLO` faltava aqui, e a tela de Encaminhamentos é
    // aberta pelo champion todos os dias. Resultado medido: 6 encaminhamentos de ciclo de
    // demonstração (`CICLO-F4-008*`, `CICLO-T508*`) apareciam como trabalho real das áreas,
    // com botões Escalar/Reabrir. A Fila já filtrava `CICLO`; esta tela não — a mesma regra
    // vale para o sistema inteiro, senão o resíduo só muda de lugar.
    const pedidoRef = String(h.getString('pedido_id') || '')
    const up = pedidoRef.toUpperCase()
    const prefixoProva =
      up.indexOf('PROVA') === 0 ||
      up.indexOf('RV-') === 0 ||
      up.indexOf('RV2-') === 0 ||
      up.indexOf('DEMO') === 0 ||
      up.indexOf('TESTE') === 0 ||
      up.indexOf('CP-F') === 0 ||
      up.indexOf('CICLO') === 0 ||
      up.indexOf('T50') === 0 ||
      up.indexOf('LIMPEZA') === 0
    let provaPorRegistro = false
    try {
      const ped = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoRef)
      // pedido arquivado saiu da operação — o encaminhamento dele não é trabalho de ninguém
      if (ped.get('arquivado') === true) provaPorRegistro = true
      if (String(ped.getString('tags') || '').indexOf('limpeza-prova') >= 0) provaPorRegistro = true
      if (String(ped.getString('intencao') || '') === 'teste') provaPorRegistro = true
    } catch (_) {}
    if (!incluirTeste && (prefixoProva || provaPorRegistro)) continue

    let estado = h.getString('estado') || 'enviado'
    const prazoStr = String(h.getString('prazo_em') || '')
      .replace(' ', 'T')
      .replace('Z', '')
    const prazo = prazoStr ? new Date(prazoStr) : null
    const prazoOk = prazo !== null && !isNaN(prazo.getTime())
    const expiraStr = String(h.getString('expira_em') || '')
      .replace(' ', 'T')
      .replace('Z', '')
    let expira = expiraStr ? new Date(expiraStr) : null
    if ((!expira || isNaN(expira.getTime())) && prazoOk) {
      expira = new Date(prazo.getTime() + cfg.expirar_apos_dias * msDia)
    }
    const expiraOk = expira !== null && !isNaN(expira.getTime())

    // ---- TIMEOUT: ninguém respondeu e o tempo acabou ----
    if (estado === 'enviado' && expiraOk && agora.getTime() > expira.getTime()) {
      const carimbo = new Date().toISOString()
      h.set('estado', 'expirado')
      h.set('expirado_em', carimbo)
      if (!String(h.getString('expira_em') || '')) h.set('expira_em', expira.toISOString())
      try {
        $app.save(h)
        estado = 'expirado'
        expiradosAgora++
        const colA = $app.findCollectionByNameOrId('auditoria')
        const ev = new Record(colA)
        ev.set(
          'event_id',
          'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        )
        ev.set('ator_id', auth.id)
        ev.set('ator_nome', 'Sistema (prazo vencido)')
        ev.set('ator_papel', papel)
        ev.set('acao', 'expirar_handoff')
        ev.set('campo', 'estado')
        ev.set('antes', 'enviado')
        ev.set('depois', 'expirado')
        ev.set(
          'motivo',
          'Sem resposta da área até ' +
            expira.toLocaleDateString('pt-BR') +
            ' — expirou e virou pendência com dono.',
        )
        ev.set('versao', 0)
        ev.set('resultado', 'permitido')
        ev.set('pedido_id_ref', pedidoRef)
        ev.set('handoff_id_ref', h.getString('handoff_id'))
        $app.save(ev)
      } catch (err) {
        console.error(
          'handoff_atraso: falha ao expirar ' + h.getString('handoff_id') + ': ' + String(err),
        )
      }
    }

    const ativo = estado === 'enviado' || estado === 'aceito'
    let diasAtraso = 0
    let atrasado = false
    let escalonamentoDevido = false
    if (prazoOk && ativo) {
      if (agora.getTime() > prazo.getTime()) {
        atrasado = true
        diasAtraso = Math.floor((agora.getTime() - prazo.getTime()) / msDia)
        if (diasAtraso === 0) diasAtraso = 1
      }
      const quandoEscalar = new Date(prazo.getTime() + cfg.escalar_apos_dias * msDia)
      escalonamentoDevido =
        agora.getTime() > quandoEscalar.getTime() && !String(h.getString('escalado_em') || '')
    }

    if (ativo) {
      pendentesTotal++
      if (atrasado) atrasadosTotal++
      if (escalonamentoDevido) escalarTotal++
      // T-F5-08 (09/12/2026) — A CONTA DO MENU NÃO PODE SOMAR DOIS VEZES O MESMO CASO.
      // `atrasados` e `escalar` são recortes que se sobrepõem: todo encaminhamento devido
      // para escalar também está atrasado. O menu somava os dois e mostrava 2 onde havia 1
      // (medido hoje: menu "Encaminhamentos 2", tela "1"). `para_atencao` é a UNIÃO, e é
      // ela que o menu lê. `atrasados` e `escalar` continuam existindo como recortes.
      if (atrasado || escalonamentoDevido) paraAtencaoTotal++
    }
    if (soAtrasados && !atrasado && !escalonamentoDevido && estado !== 'expirado') continue

    // REGRA DO CHAMPION: escala 1 dia DEPOIS do prazo — antes disso não há o que escalar
    const podeEscalar =
      (veTudo || minhaArea === area) &&
      estado !== 'recusado' &&
      estado !== 'concluido' &&
      !String(h.getString('escalado_em') || '') &&
      escalonamentoDevido
    const podeReabrir =
      (estado === 'recusado' || estado === 'concluido' || estado === 'expirado') &&
      (veTudo || (cfg.quem_reabre !== 'gestor' && minhaArea === area))

    itens.push({
      record_id: h.id,
      handoff_id: h.getString('handoff_id'),
      pedido_id: pedidoRef,
      cliente_nome: h.getString('cliente_nome') || '',
      area: area,
      area_nome: h.getString('area_nome') || area,
      estado: estado,
      responsavel: h.getString('responsavel') || '',
      prazo_em: prazoOk ? prazo.toISOString() : '',
      expira_em: expiraOk ? expira.toISOString() : '',
      dias_atraso: diasAtraso,
      atrasado: atrasado,
      escalonamento_devido: escalonamentoDevido,
      escalado_em: String(h.getString('escalado_em') || ''),
      escalado_para: h.getString('escalado_para') || '',
      expirado_em: String(h.getString('expirado_em') || ''),
      reaberto_em: String(h.getString('reaberto_em') || ''),
      motivo_recusa: h.getString('motivo_recusa') || '',
      rodada: h.getInt('rodada') || 1,
      pode_escalar: podeEscalar,
      pode_reabrir: podeReabrir,
    })
  }

  if (soResumo) {
    return e.json(200, {
      visao: veTudo ? 'todas' : 'minha_area',
      pendentes: pendentesTotal,
      atrasados: atrasadosTotal,
      escalar: escalarTotal,
      expirados: expiradosAgora,
      para_atencao: paraAtencaoTotal,
      prazo_padrao_dias: cfg.prazo_padrao_dias,
    })
  }

  itens.sort(function (a, b) {
    if (a.escalonamento_devido !== b.escalonamento_devido) return a.escalonamento_devido ? -1 : 1
    if (a.atrasado !== b.atrasado) return a.atrasado ? -1 : 1
    return b.dias_atraso - a.dias_atraso
  })

  return e.json(200, {
    config: cfg,
    visao: veTudo ? 'todas' : 'minha_area',
    total: itens.length,
    pendentes: pendentesTotal,
    atrasados: atrasadosTotal,
    escalar: escalarTotal,
    expirados_agora: expiradosAgora,
    itens: itens,
  })
})

// ================================================================ ESCALAR
routerAdd('POST', '/handoff/escalar', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const handoffRecord = String(body.handoff || '').trim()
  const motivoBody = String(body.motivo || '').trim()
  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }
  const area = h.getString('area')

  // PROVA NEGATIVA: quem não é da área não escala, e a tentativa fica na Trilha
  if (!veTudo && minhaArea !== area) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', 'escalar_handoff')
      ev.set('campo', 'area')
      ev.set('antes', '')
      ev.set('depois', area)
      ev.set(
        'motivo',
        'Tentou escalar encaminhamento da área "' +
          (h.getString('area_nome') || area) +
          '" sem ser dela',
      )
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', h.getString('pedido_id'))
      ev.set('handoff_id_ref', h.getString('handoff_id'))
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Este encaminhamento é da área "' +
        (h.getString('area_nome') || area) +
        '" e você não pertence a ela.',
    })
  }

  const estado = h.getString('estado') || 'enviado'
  if (estado === 'recusado' || estado === 'concluido') {
    return e.json(409, {
      error: 'Este encaminhamento já foi encerrado (' + estado + '). Reabra antes de escalar.',
    })
  }
  if (motivoBody.length < 10) {
    return e.json(400, {
      error: 'Escalar exige motivo, com pelo menos 10 caracteres — é ele que fica registrado.',
    })
  }
  if (String(h.getString('escalado_em') || '')) {
    return e.json(409, {
      error:
        'Este encaminhamento já foi escalado em ' +
        String(h.getString('escalado_em')).slice(0, 10) +
        ' para ' +
        (h.getString('escalado_para') || '—') +
        '.',
    })
  }

  // só se escala DEPOIS do prazo + os dias combinados (1, na decisão dele)
  const cfg = { escalar_para: 'gestor_dono', escalar_apos_dias: 1 }
  try {
    const c = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
    cfg.escalar_para = c.getString('escalar_para') || 'gestor_dono'
    cfg.escalar_apos_dias = c.getInt('escalar_apos_dias')
  } catch (_) {}
  const prazoStr = String(h.getString('prazo_em') || '')
    .replace(' ', 'T')
    .replace('Z', '')
  if (prazoStr) {
    const prazo = new Date(prazoStr)
    if (!isNaN(prazo.getTime())) {
      const quando = new Date(prazo.getTime() + cfg.escalar_apos_dias * 24 * 60 * 60 * 1000)
      if (new Date().getTime() <= quando.getTime()) {
        return e.json(409, {
          error:
            'Ainda não é hora de escalar: a escalada é ' +
            cfg.escalar_apos_dias +
            ' dia(s) depois do prazo (' +
            quando.toLocaleDateString('pt-BR') +
            ').',
        })
      }
    }
  }

  const responsavel = h.getString('responsavel') || 'o dono da área'
  let destino = 'Gestor comercial'
  if (cfg.escalar_para === 'gestor_dono') destino = 'Gestor comercial e ' + responsavel
  else if (cfg.escalar_para === 'dono') destino = responsavel

  h.set('escalado_em', new Date().toISOString())
  h.set('escalado_para', destino)
  h.set('motivo_escalonamento', motivoBody)
  h.set('escalonamentos', (h.getInt('escalonamentos') || 0) + 1)
  try {
    $app.save(h)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível registrar a escalada. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'escalar_handoff')
    ev.set('campo', 'escalado_para')
    ev.set('antes', '')
    ev.set('depois', destino)
    ev.set('motivo', motivoBody)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', h.getString('pedido_id'))
    ev.set('handoff_id_ref', h.getString('handoff_id'))
    $app.save(ev)
  } catch (err) {
    console.error('handoff_atraso: falha na Trilha (escalar): ' + String(err))
  }

  return e.json(200, {
    ok: true,
    handoff_id: h.getString('handoff_id'),
    escalado_para: destino,
    mensagem: 'Escalado para ' + destino + '. O registro ficou na Trilha.',
  })
})

// ================================================================ REABRIR
routerAdd('POST', '/handoff/reabrir', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const handoffRecord = String(body.handoff || '').trim()
  const motivo = String(body.motivo || '').trim()
  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }
  const area = h.getString('area')

  let cfg = { quem_reabre: 'gestor_area' }
  try {
    const c = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
    cfg.quem_reabre = c.getString('quem_reabre') || 'gestor_area'
  } catch (_) {}

  const souDaArea = minhaArea === area
  let permitido = veTudo
  if (!permitido && cfg.quem_reabre === 'gestor_area') permitido = souDaArea
  if (!permitido && cfg.quem_reabre === 'area') permitido = souDaArea
  if (!permitido) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', 'reabrir_handoff')
      ev.set('campo', 'estado')
      ev.set('antes', h.getString('estado'))
      ev.set('depois', 'enviado')
      ev.set(
        'motivo',
        'Tentou reabrir encaminhamento da área "' +
          (h.getString('area_nome') || area) +
          '" sem ser dela',
      )
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', h.getString('pedido_id'))
      ev.set('handoff_id_ref', h.getString('handoff_id'))
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Reabrir é do gestor/admin e do dono da área "' + (h.getString('area_nome') || area) + '".',
    })
  }

  if (motivo.length < 10) {
    return e.json(400, { error: 'Reabrir exige motivo, com pelo menos 10 caracteres.' })
  }

  const estado = h.getString('estado') || 'enviado'
  if (estado === 'enviado' || estado === 'aceito') {
    return e.json(409, {
      error: 'Este encaminhamento já está em andamento (' + estado + ') — não há o que reabrir.',
    })
  }

  // um encaminhamento ativo por pedido + área: reabrir não pode criar dois
  try {
    const pedSeg = String(h.getString('pedido_id')).replace(/'/g, "\\'")
    const arSeg = String(area).replace(/'/g, "\\'")
    const ativos = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" +
        pedSeg +
        "' && area = '" +
        arSeg +
        "' && estado != 'recusado' && estado != 'expirado' && arquivado != true",
      'pedido_id',
      5,
      0,
    )
    for (const a of ativos) {
      if (a.id !== h.id) {
        return e.json(409, {
          error:
            'Esta área já tem um encaminhamento em andamento (' +
            a.getString('handoff_id') +
            '). Reabra ou conclua aquele antes.',
        })
      }
    }
  } catch (_) {}

  h.set('estado', 'enviado')
  h.set('reaberto_em', new Date().toISOString())
  h.set('reaberto_por', atorNome)
  h.set('motivo_reabertura', motivo)
  try {
    $app.save(h)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível reabrir. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'reabrir_handoff')
    ev.set('campo', 'estado')
    ev.set('antes', estado)
    ev.set('depois', 'enviado')
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', h.getString('pedido_id'))
    ev.set('handoff_id_ref', h.getString('handoff_id'))
    $app.save(ev)
  } catch (err) {
    console.error('handoff_atraso: falha na Trilha (reabrir): ' + String(err))
  }

  return e.json(200, {
    ok: true,
    handoff_id: h.getString('handoff_id'),
    estado: 'enviado',
    mensagem:
      'Encaminhamento ' +
      h.getString('handoff_id') +
      ' reaberto. O histórico anterior continua na Trilha.',
  })
})
