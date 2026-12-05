// pocketbase/hooks/handoff_historico.js
// T-F4-006 (SPEC-4-003, onda 6) — O HISTÓRICO DE UM ENCAMINHAMENTO.
//
// Critério de aceite da task: "reabertura com trilha". O histórico é lido por
// `auditoria.handoff_id_ref` — o filtro pelo PRÓPRIO encaminhamento, e não pelo pedido (a lição da
// T-F4-002: filtrar pelo pedido misturava a oportunidade com todo o resto do cliente).
//
// A posse é conferida aqui: a área vê a trilha do que é dela; gestor/admin veem tudo.
// FALHA DE LEITURA É DITA (erro com detalhe), nunca vira "nenhum evento" — o catch vazio já
// escondeu falha de verdade na T-F4-002.

routerAdd('GET', '/handoff-historico', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'

  let handoffRecord = ''
  try {
    const q = e.request.url.query().get('handoff')
    handoffRecord = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    handoffRecord = ''
  }
  if (!handoffRecord) return e.json(400, { error: 'Informe o encaminhamento.' })

  let h = null
  try {
    h = $app.findRecordById('handoffs', handoffRecord)
  } catch (_) {
    return e.json(404, { error: 'Encaminhamento não encontrado.' })
  }
  if (!veTudo && minhaArea !== h.getString('area')) {
    return e.json(403, { error: 'Este encaminhamento não é da sua área.' })
  }

  const itens = []
  const negados = []
  try {
    const hid = String(h.getString('handoff_id')).replace(/'/g, "\\'")
    const eventos = $app.findRecordsByFilter(
      'auditoria',
      "handoff_id_ref = '" + hid + "'",
      '-created',
      200,
      0,
    )
    for (const ev of eventos) {
      const item = {
        id: ev.id,
        created: String(ev.getString('created') || ''),
        acao: ev.getString('acao') || '',
        campo: ev.getString('campo') || '',
        antes: String(ev.getString('antes') || ''),
        depois: String(ev.getString('depois') || ''),
        motivo: ev.getString('motivo') || '',
        ator_nome: ev.getString('ator_nome') || '',
        ator_papel: ev.getString('ator_papel') || '',
        resultado: ev.getString('resultado') || '',
      }
      if (item.resultado === 'negado') negados.push(item)
      else itens.push(item)
    }
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler o histórico deste encaminhamento.',
      detalhe: String(err),
    })
  }

  return e.json(200, {
    handoff_id: h.getString('handoff_id'),
    total: itens.length,
    tentativas_negadas: negados.length,
    itens: itens,
    negados: negados,
  })
})
