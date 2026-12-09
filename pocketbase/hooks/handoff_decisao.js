// pocketbase/hooks/handoff_decisao.js
// T-F4-005 — A ÁREA RESPONDE, E A PESSOA VÊ O QUE É DELA.
// Inclui a rota que REGERA o documento de encaminhamentos já enviados (correção de 04/12/2026).

// ================================================================ ACEITAR / RECUSAR / CONCLUIR
// Só quem é da área age nela. Recusa exige motivo e devolve ao responsável (RN-4.012).
routerAdd('POST', '/handoff/decidir', (e) => {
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
  const acao = String(body.acao || '').trim()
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
  if (!veTudo && minhaArea !== area) {
    return e.json(403, {
      error:
        'Este encaminhamento é da área "' +
        (h.getString('area_nome') || area) +
        '" e você não pertence a ela.',
    })
  }

  const estadoAntes = h.getString('estado') || 'enviado'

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
    console.error('handoff_decisao: falha na Trilha: ' + String(err))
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

// ================================================================ REGERAR O DOCUMENTO ENTREGUE
// Conserta encaminhamentos enviados ANTES de a montagem estar certa. Defeito de 04/12/2026:
// o bloco de CONDIÇÕES levava R$ 34.000,00 e R$ 8.500,00 para a área operacional; o marcador
// {{amostras_aprovadas}} saía cru; e a lista de escopo ficava com buraco na numeração.
// Só gestor/admin; não muda o estado do encaminhamento.
routerAdd('POST', '/handoff/regerar-documento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  if (papel !== 'gestor' && papel !== 'admin') {
    return e.json(403, { error: 'Regerar o documento entregue é do gestor (ou admin).' })
  }
  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const pedidoId = String(body.pedido || '').trim()
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

  try {
    $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado.' })
  }

  const pedSeg2 = String(pedidoId).replace(/'/g, "\\'")
  let prop = null
  try {
    const props = $app.findRecordsByFilter(
      'propostas',
      "pedido_id = '" + pedSeg2 + "' && substituido_por = ''",
      'pedido_id',
      5,
      0,
    )
    if (props.length > 0) prop = props[0]
  } catch (_) {
    prop = null
  }
  if (!prop) return e.json(409, { error: 'Este pedido não tem proposta vigente para entregar.' })

  const propostaId = prop.getString('proposta_id')
  const propostaVersao = prop.getInt('versao') || 1

  const tiraDinheiro = (texto) => {
    const ehDinheiro = (l) =>
      l.indexOf('R$') >= 0 ||
      /\d{1,3}(\.\d{3})*,\d{2}/.test(l) ||
      /\bsinal\b/i.test(l) ||
      /\bpagamento\b/i.test(l) ||
      /\bcr[eé]dito\b/i.test(l) ||
      /\bvalor restante\b/i.test(l) ||
      /\bparcela\b/i.test(l) ||
      /\bPIX\b/i.test(l) ||
      /\bfavorecido\b/i.test(l)

    const saida = []
    const linhas = String(texto).split('\n')
    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i]
      if (ehDinheiro(l)) continue
      // título órfão: linha em MAIÚSCULAS que perdeu todo o conteúdo abaixo
      const ehTitulo = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 ,.\-\/]{6,}$/.test(l.trim()) && l.trim().length > 5
      if (ehTitulo) {
        let temConteudo = false
        for (let j = i + 1; j < linhas.length; j++) {
          const n = linhas[j].trim()
          if (!n) continue
          if (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 ,.\-\/]{6,}$/.test(n) && n.length > 5) break
          if (!ehDinheiro(linhas[j])) {
            temConteudo = true
          }
          break
        }
        if (!temConteudo) continue
      }
      saida.push(l)
    }
    // RENUMERA a lista: sem os passos de dinheiro, a sequência não pode ficar com buraco
    let n = 0
    const renumerada = saida.map((l) => {
      const m = l.match(/^\s*(\d+)\.\s+(.*)$/)
      if (!m) return l
      n++
      return String(n) + '. ' + m[2]
    })
    return renumerada
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/em \d+ etapas/g, 'em ' + n + ' etapas')
      .replace(/\b\d+ etapas\b/g, n + ' etapas')
      .trim()
  }

  let blocos = []
  try {
    blocos = JSON.parse(prop.getString('blocos') || '[]')
  } catch (_) {
    blocos = []
  }
  if (!Array.isArray(blocos)) blocos = []

  // o marcador vira TABELA: ID, descrição, lote e validade
  let tabelaAmostras = 'Nenhuma amostra aprovada registrada até o envio desta proposta.'
  try {
    const aceites = $app.findRecordsByFilter(
      'amostras_aceite',
      "pedido_id = '" + pedSeg2 + "' && estado = 'aprovada'",
      'pedido_id',
      50,
      0,
    )
    if (aceites.length > 0) {
      const linhasA = []
      for (const a of aceites) {
        linhasA.push(
          String(a.getString('aceite_id') || '') +
            ' | ' +
            String(a.getString('descricao') || '') +
            ' | lote ' +
            String(a.getString('lote') || 'a definir') +
            ' | validade ' +
            String(a.getString('validade') || 'a definir'),
        )
      }
      tabelaAmostras =
        'Amostras aprovadas pelo cliente (' + aceites.length + '):\n' + linhasA.join('\n')
    }
  } catch (_) {}

  const linhaSep = '----------'
  let semValor = 'PROPOSTA ' + propostaId + ' (versão ' + propostaVersao + ')\n' + linhaSep + '\n'
  let comValor = 'PROPOSTA ' + propostaId + ' (versão ' + propostaVersao + ')\n' + linhaSep + '\n'
  for (const b of blocos) {
    const nome = String(b.bloco || '')
    const corpo = String(b.corpo || '')
    if (!corpo) continue
    const titulo = String(b.titulo || nome).toUpperCase()
    if (nome === 'investimento') {
      comValor += '\n== ' + titulo + ' ==\n' + corpo + '\n'
      continue
    }
    semValor += '\n== ' + titulo + ' ==\n' + tiraDinheiro(corpo) + '\n'
    comValor += '\n== ' + titulo + ' ==\n' + corpo + '\n'
  }
  try {
    const prods = JSON.parse(prop.getString('produtos') || '[]')
    if (Array.isArray(prods) && prods.length > 0) {
      let tabSem = '\n== PRODUTOS DESTA PROPOSTA ==\n'
      let tabCom = '\n== PRODUTOS DESTA PROPOSTA ==\n'
      for (const pr of prods) {
        const base =
          '- ' +
          String(pr.produto || '') +
          ' · ' +
          String(pr.tamanho || '') +
          ' · ' +
          String(pr.quantidade || '') +
          ' un.\n'
        tabSem += base
        tabCom +=
          base +
          (pr.objetivo_custo ? '  objetivo de custo: R$ ' + String(pr.objetivo_custo) + '\n' : '')
      }
      semValor += tabSem
      comValor += tabCom
    }
  } catch (_) {}

  comValor = comValor.split('{{amostras_aprovadas}}').join(tabelaAmostras)
  semValor = semValor.split('{{amostras_aprovadas}}').join(tabelaAmostras)
  const documentoCom = comValor.replace(/\{\{[^}]+\}\}/g, '(a preencher)')
  const documentoSem = semValor.replace(/\{\{[^}]+\}\}/g, '(a preencher)')

  let handoffs = []
  try {
    handoffs = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + pedSeg2 + "'",
      'pedido_id',
      200,
      0,
    )
  } catch (err) {
    return e.json(500, { error: 'Não consegui ler os encaminhamentos.', detalhe: String(err) })
  }

  const colD = $app.findCollectionByNameOrId('handoff_documentos')
  const regerados = []
  for (const h of handoffs) {
    const codigo = h.getString('area')
    let area = null
    try {
      area = $app.findFirstRecordByData('areas_handoff', 'codigo', codigo)
    } catch (_) {
      area = null
    }
    const ve = area ? area.getBool('ve_valor') === true : false
    const pacote = h.getString('pacote') || ''
    const comPacote = pacote ? pacote + '\n\n' + '='.repeat(48) + '\n\n' : ''
    const linhas = [
      {
        versao: ve ? 'com_valor' : 'sem_valor',
        texto: comPacote + (ve ? documentoCom : documentoSem),
      },
      {
        versao: ve ? 'sem_valor' : 'com_valor',
        texto: comPacote + (ve ? documentoSem : documentoCom),
      },
    ]
    for (const l of linhas) {
      if (!l.texto) continue
      let existente = null
      try {
        const hs = String(h.id).replace(/'/g, "\\'")
        const ls = $app.findRecordsByFilter(
          'handoff_documentos',
          "handoff_record = '" + hs + "' && versao = '" + l.versao + "'",
          'area',
          5,
          0,
        )
        if (ls.length > 0) existente = ls[0]
      } catch (_) {}
      const d = existente || new Record(colD)
      if (!existente) {
        d.set('handoff_record', h.id)
        d.set('handoff_id', h.getString('handoff_id'))
        d.set('pedido_id', pedidoId)
        d.set('area', codigo)
        d.set('versao', l.versao)
      }
      d.set('proposta_id', propostaId)
      d.set('proposta_versao', propostaVersao)
      d.set('documento', l.texto)
      try {
        $app.save(d)
      } catch (err) {
        console.error('regerar ' + h.getString('handoff_id') + ' ' + l.versao + ': ' + String(err))
      }
    }
    regerados.push({ handoff_id: h.getString('handoff_id'), area: codigo })
  }

  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', auth.get('name') || auth.get('email') || '')
    ev.set('ator_papel', papel)
    ev.set('acao', 'regerar_documento_handoff')
    ev.set('campo', 'documento')
    ev.set('antes', 'vazamento de valores, marcador cru e numeracao com buraco')
    ev.set('depois', 'sem valores, amostras preenchidas e lista renumerada')
    ev.set(
      'motivo',
      'Correção do documento entregue — defeito apontado pelo champion em 04/12/2026',
    )
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', pedidoId)
    $app.save(ev)
  } catch (_) {}

  return e.json(200, {
    ok: true,
    regerados: regerados,
    mensagem:
      regerados.length > 0
        ? 'Documento regerado para ' + regerados.length + ' encaminhamento(s).'
        : 'Este pedido não tem encaminhamento para regerar.',
  })
})

// ================================================================ ARQUIVAR UM ENCAMINHAMENTO
// Pedido do champion (05/12/2026): limpar os encaminhamentos de teste do pedido da Maria.
// ARQUIVAR, nunca apagar — há documento entregue e evento na Trilha. A coleção tem updateRule
// null (só superusuário), então a regra vive AQUI, no hook (a lição da T-F4-002).
routerAdd('POST', '/handoff/arquivar', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  if (papel !== 'gestor' && papel !== 'admin') {
    return e.json(403, { error: 'Arquivar encaminhamento é do gestor (ou admin).' })
  }
  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const handoffRecord = String(body.handoff || '').trim()
  const motivo = String(body.motivo || '').trim()
  const desarquivar = body.desarquivar === true
  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })
  if (!desarquivar && motivo.length < 10) {
    return e.json(400, { error: 'Para arquivar, escreva o motivo (mínimo 10 caracteres).' })
  }

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }

  const antes = h.getBool('arquivado') === true
  h.set('arquivado', !desarquivar)
  h.set('motivo_arquivamento', desarquivar ? '' : motivo)
  try {
    $app.save(h)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível arquivar. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  // o documento entregue sai junto da tela (só arquiva, não apaga)
  try {
    const hs = String(h.id).replace(/'/g, "\\'")
    const docs = $app.findRecordsByFilter(
      'handoff_documentos',
      "handoff_record = '" + hs + "'",
      'area',
      10,
      0,
    )
    for (const d of docs) {
      d.set('arquivado', !desarquivar)
      try {
        $app.save(d)
      } catch (_) {}
    }
  } catch (err) {
    console.error('arquivar: documento nao acompanhou: ' + String(err))
  }

  // a Trilha registra a limpeza: quem, o quê e por quê
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', auth.get('name') || auth.get('email') || '')
    ev.set('ator_papel', papel)
    ev.set('acao', desarquivar ? 'desarquivar_handoff' : 'arquivar_handoff')
    ev.set('campo', 'arquivado')
    ev.set('antes', antes ? 'sim' : 'nao')
    ev.set('depois', desarquivar ? 'nao' : 'sim')
    ev.set('motivo', motivo || 'desarquivado pelo gestor')
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', h.getString('pedido_id'))
    $app.save(ev)
  } catch (_) {}

  return e.json(200, {
    ok: true,
    arquivado: !desarquivar,
    handoff_id: h.getString('handoff_id'),
    mensagem: desarquivar
      ? 'Encaminhamento ' + h.getString('handoff_id') + ' voltou a aparecer.'
      : 'Encaminhamento ' + h.getString('handoff_id') + ' arquivado. Nada foi apagado.',
  })
})

// ================================================================ MINHAS ÁREAS
routerAdd('GET', '/handoff-minhas', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && !minhaArea) {
    return e.json(200, { itens: [], total: 0, mensagem: 'Você não está em nenhuma área.' })
  }

  let lista = []
  try {
    lista = $app.findRecordsByFilter(
      'handoffs',
      "estado != '' && arquivado != true",
      'pedido_id',
      300,
      0,
    )
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler os encaminhamentos.',
      detalhe: String(err),
    })
  }

  const itens = []
  for (const h of lista) {
    const area = h.getString('area')
    if (!veTudo && minhaArea !== area) continue
    // T-F5-08 (09/12/2026) — o "Meus encaminhamentos" da área também não pode listar
    // demonstração: a mesma regra da tela vale em TODAS as superfícies que mostram
    // encaminhamento, senão o resíduo só muda de lugar.
    const pedRef = String(h.getString('pedido_id') || '').toUpperCase()
    const prefixoDemo =
      pedRef.indexOf('PROVA') === 0 ||
      pedRef.indexOf('RV-') === 0 ||
      pedRef.indexOf('RV2-') === 0 ||
      pedRef.indexOf('DEMO') === 0 ||
      pedRef.indexOf('TESTE') === 0 ||
      pedRef.indexOf('CP-F') === 0 ||
      pedRef.indexOf('CICLO') === 0 ||
      pedRef.indexOf('T50') === 0 ||
      pedRef.indexOf('LIMPEZA') === 0
    if (prefixoDemo) continue
    let arquivadoPedido = false
    try {
      const ped = $app.findFirstRecordByData('pedidos', 'pedido_id', h.getString('pedido_id'))
      if (ped.get('arquivado') === true) arquivadoPedido = true
    } catch (_) {}
    if (arquivadoPedido) continue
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
    minha_area: minhaArea,
    ve_tudo: veTudo,
  })
})
