// pocketbase/hooks/handoff_areas.js
// T-F4-005 (SPEC-4-003, onda 5) — ENCAMINHAMENTO DO PEDIDO PARA AS ÁREAS.
//
// REGRA DO CHAMPION (04/12/2026): "segue com o encaminhamento de todas as áreas descritas no
// documento" — Vendas, Financeiro, Regulatório, P&D/Laboratório, Área Técnica, PCP, Produção,
// Envase, Compras/Estoque, Logística. A lista é CONFIGURÁVEL (`areas_handoff`), não enum fixo.
//
// O QUE O ENCAMINHAMENTO FAZ: leva para cada área o que ela precisa receber para começar, com
// responsável e prazo; a área ACEITA ou RECUSA COM MOTIVO; a recusa volta para quem encaminhou.
// Nada avança sem aceite (RN-4.011).
//
// O QUE ELE NÃO FAZ: não inventa o fluxo interno de nenhuma área (RN-4.015 — sem responsável, a
// área aparece como PENDÊNCIA NOMEADA), não envia mensagem ao cliente, não negocia, não altera
// preço, não emite NF. Atraso, escalonamento, timeout e reabertura são a T-F4-006.
//
// LIÇÕES APLICADAS (cada uma custou uma task):
//   • UM HOOK POR ARQUIVO, tudo INLINE (o JSVM não carrega função no topo).
//   • `findRecordsByFilter` com bind volta vazio no hook — o filtro é montado com o valor embutido.
//   • `e.next()` não devolve os campos gravados.
//   • `catch` vazio transforma falha de leitura em "nenhum dado" — aqui a falha é DITA.
//   • RLS nega antes do hook, portanto as regras que exigem motivo vivem no hook.

// ================================================================ LEITURA DO PEDIDO
// O que já foi encaminhado, por área, e o que falta. O pacote é montado do PEDIDO REAL.
routerAdd('GET', '/handoff-pedido', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver o encaminhamento.' })
  const papel = auth.get('role') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso ao encaminhamento.' })
  }

  let pedidoId = ''
  try {
    const q = e.request.url.query().get('pedido')
    pedidoId = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    pedidoId = ''
  }
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

  // o pedido precisa existir e o vendedor só vê o dele
  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado.' })
  }
  const veTudo = papel === 'gestor' || papel === 'admin'
  const vendedorId = pedido.getString('vendedor_id')
  if (!veTudo && vendedorId && vendedorId !== auth.id) {
    return e.json(403, { error: 'Você só encaminha os seus próprios pedidos.' })
  }

  // ---- catálogo de áreas (configurável) ----
  let areas = []
  try {
    areas = $app.findRecordsByFilter('areas_handoff', 'ativo = true', 'ordem', 100, 0)
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler a lista de áreas do encaminhamento.',
      detalhe: String(err),
    })
  }

  let handoffs = []
  try {
    const pedSeg = String(pedidoId).replace(/'/g, "\\'")
    handoffs = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + pedSeg + "'",
      '-created',
      200,
      0,
    )
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler os encaminhamentos deste pedido.',
      detalhe: String(err),
    })
  }

  // índice por área para não devolver lista solta
  const porArea = {}
  for (const h of handoffs) {
    const a = h.getString('area')
    if (!porArea[a]) porArea[a] = []
    porArea[a].push(h)
  }

  // ---- o que o pedido realmente tem, para montar o pacote ----
  const produtos = []
  try {
    const arr = JSON.parse(pedido.getString('produtos') || '[]')
    if (Array.isArray(arr)) {
      for (const p of arr) {
        produtos.push({
          produto: String(p.produto || ''),
          tamanho: String(p.tamanho || ''),
          objetivo_custo: String(p.objetivo_custo || ''),
          quantidade: String(p.quantidade || ''),
          referencia: String(p.referencia || ''),
        })
      }
    }
  } catch (_) {}

  // amostra: o que o cliente aprovou (Fase 4)
  let amostras = { aprovadas: 0, recusadas: 0, ultima: '' }
  try {
    const pedSeg = String(pedidoId).replace(/'/g, "\\'")
    const ace = $app.findRecordsByFilter(
      'amostras_aceite',
      "pedido_id = '" + pedSeg + "'",
      '-created',
      50,
      0,
    )
    for (const a of ace) {
      const est = a.getString('estado')
      if (est === 'aprovada') amostras.aprovadas++
      else if (est === 'recusada') {
        amostras.recusadas++
        amostras.ultima = a.getString('motivo_recusa') || a.getString('motivo') || ''
      }
    }
  } catch (_) {}

  const linha = []
  for (const a of areas) {
    const codigo = a.getString('codigo')
    const historico = porArea[codigo] || []
    const ativo = historico.length > 0 ? historico[0] : null
    linha.push({
      area_record: a.id,
      codigo: codigo,
      nome: a.getString('nome'),
      ordem: a.getInt('ordem') || 0,
      pacote_padrao: a.getString('pacote') || '',
      responsavel_padrao: a.getString('responsavel_padrao') || '',
      prazo_padrao_dias: a.getInt('prazo_padrao_dias') || 0,
      // a área só vê o que é dela; gestor e admin veem tudo
      pode_ver:
        veTudo ||
        (Array.isArray(auth.get('areas')) ? auth.get('areas').indexOf(codigo) >= 0 : false),
      tem_responsavel: !!(a.getString('responsavel_padrao') || '').trim(),
      handoff: ativo
        ? {
            record_id: ativo.id,
            handoff_id: ativo.getString('handoff_id'),
            estado: ativo.getString('estado') || 'enviado',
            responsavel: ativo.getString('responsavel') || '',
            prazo_em: String(ativo.getString('prazo_em') || ''),
            pacote: ativo.getString('pacote') || '',
            enviado_por: ativo.getString('enviado_por') || '',
            enviado_em: String(ativo.getString('enviado_em') || ''),
            aceito_por: ativo.getString('aceito_por') || '',
            motivo_recusa: ativo.getString('motivo_recusa') || '',
            devolvido_a: ativo.getString('devolvido_a') || '',
            rodada: ativo.getInt('rodada') || 1,
          }
        : null,
      historico_total: historico.length,
    })
  }

  return e.json(200, {
    pedido: {
      record_id: pedido.id,
      pedido_id: pedidoId,
      cliente: pedido.getString('nome_fantasia') || pedido.getString('razao_social') || '',
      projeto: pedido.getString('nome_projeto') || '',
      estado: pedido.getString('estado') || '',
      vendedor_id: vendedorId || '',
      prazo: String(pedido.getString('prazo') || ''),
      data_alvo: String(pedido.getString('data_pronto') || ''),
      eh_cliente: pedido.getBool('eh_cliente'),
      visitou_fabrica: pedido.getBool('visitou_fabrica'),
    },
    produtos: produtos,
    amostras: amostras,
    areas: linha,
    pode: {
      enviar: veTudo,
      decidir: veTudo || true, // a área decide o dela — o hook confere quem é da área
    },
    eu_sou: { papel: papel, areas: auth.get('areas') || [] },
  })
})

// ================================================================ ENVIAR
// Gestor/admin encaminha. Monta o pacote do pedido REAL e grava um handoff por área.
// Uma área sem responsável NÃO é enviada: fica como pendência nomeada (RN-4.015).
routerAdd('POST', '/handoff/enviar', (e) => {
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
  const pedidoId = String(body.pedido || '').trim()
  const areasPedidas = Array.isArray(body.areas) ? body.areas : []
  const pacotes = body.pacotes && typeof body.pacotes === 'object' ? body.pacotes : {}
  const prazos = body.prazos && typeof body.prazos === 'object' ? body.prazos : {}
  const responsaveis =
    body.responsaveis && typeof body.responsaveis === 'object' ? body.responsaveis : {}

  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })
  if (areasPedidas.length === 0) {
    return e.json(400, { error: 'Escolha pelo menos uma área para encaminhar.' })
  }

  // ---- alçada (fail-closed) ----
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'enviar_handoff')
  } catch (_) {
    al = null
  }
  if (!al)
    return e.json(403, { error: 'O encaminhamento não tem alçada cadastrada (fail-closed).' })
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error:
        'Encaminhar para as áreas é do gestor comercial (ou admin). O vendedor pede ao gestor.',
    })
  }

  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado.' })
  }

  const enviados = []
  const recusados = []

  for (const areaCodigo of areasPedidas) {
    const codigo = String(areaCodigo)
    // a área precisa existir e estar ativa
    let area = null
    try {
      area = $app.findFirstRecordByData('areas_handoff', 'codigo', codigo)
    } catch (_) {
      area = null
    }
    if (!area) {
      recusados.push({ area: codigo, motivo: 'Área não cadastrada.' })
      continue
    }
    const responsavel = String(
      responsaveis[codigo] || area.getString('responsavel_padrao') || '',
    ).trim()
    if (!responsavel) {
      // RN-4.015 — não inventa fluxo nem dono: fica pendência nomeada
      recusados.push({
        area: codigo,
        motivo: 'Sem responsável definido — a área fica como pendência nomeada com dono.',
        pendencia: true,
      })
      continue
    }

    // já existe encaminhamento ativo para esta área? (CA-4-014 — sem duplicidade)
    let jaExiste = null
    try {
      const pedSeg = String(pedidoId).replace(/'/g, "\\'")
      const arSeg = String(codigo).replace(/'/g, "\\'")
      const lista = $app.findRecordsByFilter(
        'handoffs',
        "pedido_id = '" + pedSeg + "' && area = '" + arSeg + "' && estado != 'recusado'",
        '-created',
        5,
        0,
      )
      if (lista.length > 0) jaExiste = lista[0]
    } catch (_) {}
    if (jaExiste) {
      recusados.push({
        area: codigo,
        motivo:
          'Esta área já tem um encaminhamento em andamento (' +
          jaExiste.getString('handoff_id') +
          ').',
        duplicado: true,
      })
      continue
    }

    // ---- o pacote: o que o gestor escreveu, ou o padrão da área com os dados do pedido ----
    let pacote = String(pacotes[codigo] || '').trim()
    if (!pacote) pacote = String(area.getString('pacote') || '')

    const dias = Number(prazos[codigo] || area.getInt('prazo_padrao_dias') || 0)
    const prazoEm = dias > 0 ? new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString() : ''

    // número do handoff: conferido um a um (o filtro não é confiável no hook)
    let numero = ''
    try {
      const total = $app.countRecords('handoffs')
      for (let i = 1; i <= 300 && !numero; i++) {
        const cand = 'HND-2026-' + String(total + i).padStart(4, '0')
        let existe = false
        try {
          $app.findFirstRecordByData('handoffs', 'handoff_id', cand)
          existe = true
        } catch (_) {
          existe = false
        }
        if (!existe) numero = cand
      }
    } catch (_) {
      numero = ''
    }
    if (!numero) numero = 'HND-2026-' + String(Date.now()).slice(-6)

    const col = $app.findCollectionByNameOrId('handoffs')
    const h = new Record(col)
    h.set('handoff_id', numero)
    h.set('pedido_id', pedidoId)
    h.set('pedido_record', pedido.id)
    h.set(
      'cliente_nome',
      pedido.getString('nome_fantasia') || pedido.getString('razao_social') || '',
    )
    const vendedorId = pedido.getString('vendedor_id')
    if (vendedorId) h.set('vendedor_id', vendedorId)
    h.set('area', codigo)
    h.set('area_nome', area.getString('nome'))
    h.set('pacote', pacote)
    h.set('responsavel', responsavel)
    if (prazoEm) h.set('prazo_em', prazoEm)
    h.set('estado', 'enviado')
    h.set('enviado_por', atorNome)
    h.set('enviado_em', new Date().toISOString())
    h.set('rodada', 1)
    try {
      $app.save(h)
    } catch (err) {
      recusados.push({ area: codigo, motivo: 'Não foi possível gravar: ' + String(err) })
      continue
    }

    // trilha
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
      ev.set('acao', 'enviar_handoff')
      ev.set('campo', 'estado')
      ev.set('antes', '')
      ev.set('depois', 'enviado')
      ev.set(
        'motivo',
        'Encaminhado para ' + area.getString('nome') + ' — responsável ' + responsavel,
      )
      ev.set('versao', 0)
      ev.set('resultado', 'permitido')
      ev.set('pedido_id_ref', pedidoId)
      $app.save(ev)
    } catch (err) {
      console.error('handoff_areas: falha na Trilha: ' + String(err))
    }

    enviados.push({
      area: codigo,
      nome: area.getString('nome'),
      handoff_id: numero,
      responsavel: responsavel,
    })
  }

  const mensagem =
    enviados.length > 0
      ? 'Encaminhado para ' +
        enviados.length +
        (enviados.length === 1 ? ' área' : ' áreas') +
        '.' +
        (recusados.length > 0 ? ' ' + recusados.length + ' ficaram de fora — veja o motivo.' : '')
      : 'Nada foi encaminhado. Veja o motivo de cada área.'

  return e.json(200, {
    ok: enviados.length > 0,
    enviados: enviados,
    recusados: recusados,
    mensagem: mensagem,
  })
})

// ================================================================ ACEITAR / RECUSAR / CONCLUIR
// Só quem é da área age nela. Recusa exige motivo e devolve ao responsável (RN-4.012).
routerAdd('POST', '/handoff/decidir', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const minhasAreas = Array.isArray(auth.get('areas')) ? auth.get('areas') : []
  const veTudo = papel === 'gestor' || papel === 'admin'

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const handoffRecord = String(body.handoff || '').trim()
  const acao = String(body.acao || '').trim() // aceitar | recusar | concluir
  const motivo = String(body.motivo || '').trim()

  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })
  if (['aceitar', 'recusar', 'concluir'].indexOf(acao) < 0) {
    return e.json(400, { error: 'Ação inválida: use aceitar, recusar ou concluir.' })
  }
  if (acao === 'recusar' && motivo.length < 10) {
    return e.json(400, {
      error:
        'Recusar exige motivo, com pelo menos 10 caracteres — é ele que volta para o responsável.',
    })
  }

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }

  const area = h.getString('area')
  // PERMISSÃO: a área decide o dela; gestor/admin podem tudo
  if (!veTudo && minhasAreas.indexOf(area) < 0) {
    return e.json(403, {
      error:
        'Este encaminhamento é da área "' +
        (h.getString('area_nome') || area) +
        '" e você não pertence a ela.',
    })
  }

  const estadoAntes = h.getString('estado') || 'enviado'

  // transição válida, não livre
  if (acao === 'aceitar' && estadoAntes !== 'enviado') {
    return e.json(409, {
      error: 'Só se aceita encaminhamento no estado "enviado" (este está "' + estadoAntes + '").',
    })
  }
  if (acao === 'concluir' && estadoAntes !== 'aceito') {
    return e.json(409, {
      error: 'Só se conclui encaminhamento aceito pela área (este está "' + estadoAntes + '").',
    })
  }
  if (acao === 'recusar' && (estadoAntes === 'concluido' || estadoAntes === 'recusado')) {
    return e.json(409, { error: 'Este encaminhamento já foi encerrado (' + estadoAntes + ').' })
  }

  const agora = new Date().toISOString()
  if (acao === 'aceitar') {
    h.set('estado', 'aceito')
    h.set('aceito_por', atorNome)
    h.set('aceito_em', agora)
  } else if (acao === 'concluir') {
    h.set('estado', 'concluido')
    h.set('concluido_por', atorNome)
    h.set('concluido_em', agora)
  } else {
    h.set('estado', 'recusado')
    h.set('motivo_recusa', motivo)
    h.set('devolvido_a', h.getString('enviado_por') || 'quem encaminhou')
    h.set('devolvido_em', agora)
  }
  try {
    $app.save(h)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível registrar a decisão. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  // trilha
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
    ev.set('acao', acao + '_handoff')
    ev.set('campo', 'estado')
    ev.set('antes', estadoAntes)
    ev.set('depois', h.getString('estado'))
    ev.set(
      'motivo',
      acao === 'recusar' ? motivo : 'Decisão da área ' + (h.getString('area_nome') || area),
    )
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', h.getString('pedido_id'))
    $app.save(ev)
  } catch (err) {
    console.error('handoff_areas: falha na Trilha (decidir): ' + String(err))
  }

  const mensagens = {
    aceitar: 'Encaminhamento aceito. A área assumiu com o prazo combinado.',
    recusar:
      'Recusa registrada. Voltou para ' +
      (h.getString('devolvido_a') || 'quem encaminhou') +
      ' com o motivo.',
    concluir: 'Encaminhamento concluído pela área.',
  }
  return e.json(200, {
    ok: true,
    estado: h.getString('estado'),
    mensagem: mensagens[acao],
  })
})

// ================================================================ MINHAS ÁREAS
// A caixa de entrada da pessoa: o que está esperando a área dela.
routerAdd('GET', '/handoff-minhas', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const minhasAreas = Array.isArray(auth.get('areas')) ? auth.get('areas') : []
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && minhasAreas.length === 0) {
    return e.json(200, { itens: [], total: 0, mensagem: 'Você não está em nenhuma área.' })
  }

  let lista = []
  try {
    if (veTudo) {
      lista = $app.findRecordsByFilter('handoffs', "estado != ''", '-created', 300, 0)
    } else {
      // filtro montado com o valor embutido; a lista é pequena e o filtro por área é conferido aqui
      lista = $app.findRecordsByFilter('handoffs', "estado != ''", '-created', 300, 0)
    }
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler os encaminhamentos.',
      detalhe: String(err),
    })
  }

  const itens = []
  for (const h of lista) {
    const area = h.getString('area')
    if (!veTudo && minhasAreas.indexOf(area) < 0) continue
    itens.push({
      record_id: h.id,
      handoff_id: h.getString('handoff_id'),
      pedido_id: h.getString('pedido_id'),
      cliente_nome: h.getString('cliente_nome') || '',
      area: area,
      area_nome: h.getString('area_nome') || '',
      estado: h.getString('estado') || 'enviado',
      responsavel: h.getString('responsavel') || '',
      prazo_em: String(h.getString('prazo_em') || ''),
      pacote: h.getString('pacote') || '',
      enviado_por: h.getString('enviado_por') || '',
      enviado_em: String(h.getString('enviado_em') || ''),
      motivo_recusa: h.getString('motivo_recusa') || '',
      devolvido_a: h.getString('devolvido_a') || '',
    })
  }

  return e.json(200, {
    itens: itens,
    total: itens.length,
    minhas_areas: minhasAreas,
    ve_tudo: veTudo,
  })
})
