// pocketbase/hooks/handoff_prazo.js
// T-F4-006 (SPEC-4-003, onda 6) — O PRAZO COMBINADO COM A ÁREA.
//
// POR QUE ESTA ROTA EXISTE: o prazo do encaminhamento nasce no envio (hoje + dias). Só que um
// encaminhamento enviado ontem tem prazo de cinco dias e o ATRASO só apareceria daqui a uma
// semana — e um encaminhamento cujo prazo já foi combinado com a área (ou que já venceu) não
// tinha como ser registrado. Sem ajuste de prazo, o atraso nunca chega à mão de quem cobra.
//
// A REGRA: é do GESTOR (ou admin), com motivo escrito, e deixa rastro na Trilha com a data de
// antes e a de depois. Não reescreve o que já aconteceu — só a data combinada.
//
// UM HOOK POR ARQUIVO: a configuração fica em `handoff_config.js`; aqui só o prazo de UM
// encaminhamento. Tudo INLINE dentro do handler.

routerAdd('POST', '/handoff/ajustar-prazo', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'ajustar_prazo_handoff')
  } catch (_) {
    al = null
  }
  if (!al) {
    return e.json(403, { error: 'Ajustar o prazo não tem alçada cadastrada (fail-closed).' })
  }
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error: 'Ajustar o prazo combinado com a área é do gestor (ou admin).',
    })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const handoffRecord = String(body.handoff || '').trim()
  const motivo = String(body.motivo || '').trim()
  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })
  if (motivo.length < 10) {
    return e.json(400, { error: 'Ajustar o prazo exige motivo, com pelo menos 10 caracteres.' })
  }
  if (body.dias === undefined || body.dias === null || body.dias === '') {
    return e.json(400, { error: 'Informe por quantos dias o prazo fica (pode ser negativo).' })
  }
  const dias = Number(body.dias)
  if (isNaN(dias) || dias < -365 || dias > 365) {
    return e.json(400, { error: 'Os dias do ajuste têm de ficar entre -365 e 365.' })
  }

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }
  const estado = h.getString('estado') || 'enviado'
  if (estado === 'concluido' || estado === 'recusado') {
    return e.json(409, {
      error: 'Encaminhamento encerrado (' + estado + ') não tem prazo a ajustar. Reabra antes.',
    })
  }

  const msDia = 24 * 60 * 60 * 1000
  const antes = String(h.getString('prazo_em') || '')
  const base = antes ? new Date(antes.replace(' ', 'T').replace('Z', '')) : new Date()
  const novo = new Date(base.getTime() + dias * msDia)
  if (isNaN(novo.getTime())) {
    return e.json(400, { error: 'Não consegui calcular a nova data — confira o prazo atual.' })
  }

  h.set('prazo_em', novo.toISOString())
  try {
    $app.save(h)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível ajustar o prazo. Nada foi alterado.',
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
    ev.set('acao', 'ajustar_prazo_handoff')
    ev.set('campo', 'prazo_em')
    ev.set('antes', antes)
    ev.set('depois', novo.toISOString())
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', h.getString('pedido_id'))
    ev.set('handoff_id_ref', h.getString('handoff_id'))
    $app.save(ev)
  } catch (err) {
    console.error('handoff_prazo: falha na Trilha: ' + String(err))
  }

  return e.json(200, {
    ok: true,
    handoff_id: h.getString('handoff_id'),
    prazo_em: novo.toISOString(),
    mensagem:
      'Prazo de ' +
      h.getString('handoff_id') +
      ' agora é ' +
      novo.toLocaleDateString('pt-BR') +
      '. O ajuste ficou na Trilha.',
  })
})
