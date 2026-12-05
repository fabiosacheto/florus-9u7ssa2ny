// pocketbase/hooks/handoff_decisao.js
// T-F4-005 — A ÁREA RESPONDE E A PESSOA VÊ O QUE É DELA.
//
// ARQUIVO SEPARADO PARA NÃO TRUNCAR: o envio já vive em `handoff_areas.js` e o documento em
// `handoff_documento.js`. Dois arquivos, três responsabilidades — cada um pequeno o bastante para
// chegar inteiro. (Publicar arquivo grande pela API trunca; é a lição de 18/11 e de 30/11.)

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
    lista = $app.findRecordsByFilter('handoffs', "estado != ''", 'pedido_id', 300, 0)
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
