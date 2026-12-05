// pocketbase/hooks/handoff_documento.js
// T-F4-005 — A ÁREA LÊ O QUE RECEBEU: a proposta (com ou sem valor, conforme a área).
//
// PALAVRAS DO CHAMPION (04/12/2026): "cada área deve receber a proposta para saber exatamente o que
// o cliente comprou e o que a Florus deve fazer. Para as áreas que não têm relação com o comercial
// ou o financeiro, não é necessário informar valores."
// E sobre a trava: "Sim — regra no servidor: a área sem permissão recebe erro ao pedir os valores."
//
// ARQUIVO SEPARADO PORQUE UM HOOK POR ARQUIVO: o `handoff_areas.js` já cuida do envio e da decisão;
// esta rota só entrega o documento. Dois arquivos, duas responsabilidades, nada se perde no caminho.
//
// A REGRA, EM UMA LINHA:
//   com_valor  → gestor, admin, Vendas e Financeiro
//   sem_valor  → gestor, admin e a própria área
// A área operacional que pedir a versão com valor recebe 403, e a tentativa vai para a Trilha.

routerAdd('GET', '/handoff-documento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver o documento.' })
  const papel = auth.get('role') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'
  const areaComercialOuFinanceira = minhaArea === 'vendas' || minhaArea === 'financeiro'

  let handoffRecord = ''
  let versaoPedida = ''
  try {
    const q = e.request.url.query().get('handoff')
    handoffRecord = q === null || q === undefined ? '' : String(q)
    const qv = e.request.url.query().get('versao')
    versaoPedida = qv === null || qv === undefined ? '' : String(qv)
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
  const area = h.getString('area')

  // quem pode abrir o documento deste encaminhamento: a área dele, o gestor e o admin
  if (!veTudo && minhaArea !== area) {
    return e.json(403, {
      error:
        'Este encaminhamento é da área "' +
        (h.getString('area_nome') || area) +
        '" e você não pertence a ela.',
    })
  }

  const podeComValor = veTudo || areaComercialOuFinanceira

  // ---- A TRAVA PEDIDA POR ELE: erro explícito, não omissão silenciosa ----
  if (versaoPedida === 'com_valor' && !podeComValor) {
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
      ev.set('acao', 'ler_documento_handoff')
      ev.set('campo', 'versao')
      ev.set('antes', '')
      ev.set('depois', 'com_valor')
      ev.set(
        'motivo',
        'Tentativa de ler a proposta com valores sem relação com comercial/financeiro',
      )
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', h.getString('pedido_id'))
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'A versão com valores é do comercial e do financeiro. Você recebeu a proposta sem os valores.',
    })
  }

  const versaoFinal = podeComValor && versaoPedida === 'com_valor' ? 'com_valor' : 'sem_valor'

  let doc = null
  try {
    const hSeg = String(h.id).replace(/'/g, "\\'")
    const lista = $app.findRecordsByFilter(
      'handoff_documentos',
      "handoff_record = '" + hSeg + "' && versao = '" + versaoFinal + "'",
      'area',
      5,
      0,
    )
    if (lista.length > 0) doc = lista[0]
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler o documento deste encaminhamento.',
      detalhe: String(err),
    })
  }

  // se a linha pedida não existir, devolve a que existe — nunca inventa conteúdo
  if (!doc) {
    try {
      const hSeg2 = String(h.id).replace(/'/g, "\\'")
      const alt = $app.findRecordsByFilter(
        'handoff_documentos',
        "handoff_record = '" + hSeg2 + "' && versao = 'sem_valor'",
        'area',
        5,
        0,
      )
      if (alt.length > 0) doc = alt[0]
    } catch (_) {}
  }

  return e.json(200, {
    handoff_id: h.getString('handoff_id'),
    pedido_id: h.getString('pedido_id'),
    area: area,
    ve_valor: podeComValor,
    versao_entregue: doc ? doc.getString('versao') : versaoFinal,
    proposta_id: doc ? doc.getString('proposta_id') : '',
    proposta_versao: doc ? doc.getInt('proposta_versao') : 0,
    documento: doc ? doc.getString('documento') : '',
    tem_documento: !!doc,
    aviso: podeComValor
      ? ''
      : 'Esta é a proposta sem os valores: preço, margem e condições de pagamento ficam com o comercial.',
  })
})
