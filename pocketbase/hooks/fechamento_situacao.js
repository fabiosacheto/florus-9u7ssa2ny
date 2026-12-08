// pocketbase/hooks/fechamento_situacao.js
// T-F5-04 — A SITUAÇÃO DO FECHAMENTO (SÓ LÊ). Alimenta o bloco "Fechamento" da prontidão.
// Separado de fechamento.js porque cada arquivo de hook deve ficar pequeno (hook grande trunca).
// Toda a lógica é INLINE no callback: o JSVM do PocketBase executa callbacks em pool separado.
// Rotas na raiz.

routerAdd('GET', '/fechamento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver o fechamento.' })

  function qget(nome) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined ? '' : String(v)
    } catch (_) {
      return ''
    }
  }
  const pedidoId = qget('pedido')
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  if (pedido.getBool('arquivado') === true) {
    return e.json(410, { error: 'Este pedido está arquivado.' })
  }

  const papel = String(auth.get('role') || '')
  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = !!vendedorId && vendedorId === auth.id
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && !ehDono) {
    return e.json(403, { error: 'Você não tem acesso ao fechamento desta oportunidade.' })
  }

  const seg = String(pedidoId).replace(/'/g, "\\'")
  let hist = []
  try {
    hist = $app.findRecordsByFilter('fechamentos', "pedido_id = '" + seg + "'", '-created', 50, 0)
  } catch (_) {
    hist = []
  }

  let atual = null
  for (const f of hist) {
    if (f.getString('estado') === 'encerrado') {
      atual = f
      break
    }
  }
  if (!atual) {
    for (const f of hist) {
      if (f.getString('estado') === 'aceite_registrado') {
        atual = f
        break
      }
    }
  }

  // ---- o que impede encerrar: mesma régua do /fechamento/encerrar
  const faltas = []
  const vivo =
    !!atual && atual.getString('estado') === 'aceite_registrado' && !!atual.getString('aceite_em')
  if (!vivo) {
    faltas.push({
      codigo: 'aceite_ausente',
      texto: 'o aceite final ainda não foi registrado',
      dono: 'Vendedor do pedido',
    })
  }

  let cobranca = null
  try {
    const cobs = $app.findRecordsByFilter(
      'cobrancas',
      "pedido_id = '" + seg + "'",
      '-created',
      20,
      0,
    )
    for (const c of cobs) {
      if (c.getString('estado') !== 'isenta') {
        cobranca = c
        break
      }
    }
  } catch (_) {
    cobranca = null
  }
  if (cobranca) {
    const est = cobranca.getString('estado')
    const cobrado = Number(cobranca.get('valor')) || 0
    if (est !== 'confirmada' && est !== 'paga') {
      faltas.push({
        codigo: 'pagamento_pendente',
        texto:
          'a amostra ' +
          (cobranca.getString('cobranca_id') || '') +
          ' está ' +
          (est || 'sem estado') +
          ' — o pagamento não está confirmado',
        dono: 'Financeiro',
      })
    }
    let pago = 0
    let temMov = false
    try {
      const movs = $app.findRecordsByFilter(
        'movimentos_cobranca',
        "cobranca_id = '" + String(cobranca.getString('cobranca_id')).replace(/'/g, "\\'") + "'",
        'created',
        50,
        0,
      )
      for (const m of movs) {
        if (m.getString('tipo') === 'pagamento') {
          pago += Number(m.get('valor')) || 0
          temMov = true
        }
      }
    } catch (_) {}
    if (!temMov) {
      const vp = Number(cobranca.get('valor_pago')) || 0
      if (vp > 0) {
        pago = vp
        temMov = true
      }
    }
    if (temMov && Math.abs(pago - cobrado) > 0.009) {
      faltas.push({
        codigo: 'pagamento_divergente',
        texto:
          'o pagamento da amostra divergiu: cobrado R$ ' +
          cobrado.toFixed(2).replace('.', ',') +
          ' e recebido R$ ' +
          pago.toFixed(2).replace('.', ',') +
          ' — a diferença precisa de dono antes de encerrar',
        dono: 'Financeiro',
      })
    }
  }

  let handoffs = []
  try {
    handoffs = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + seg + "' && arquivado != true",
      'area',
      100,
      0,
    )
  } catch (_) {
    handoffs = []
  }
  const agoraMs = new Date().getTime()
  const porArea = {}
  for (const h of handoffs) {
    const cod = h.getString('area')
    const a = porArea[cod]
    if (!a) {
      porArea[cod] = h
      continue
    }
    const dh =
      new Date(
        String(h.getString('enviado_em') || h.getString('created')).replace(' ', 'T'),
      ).getTime() || 0
    const da =
      new Date(
        String(a.getString('enviado_em') || a.getString('created')).replace(' ', 'T'),
      ).getTime() || 0
    if (dh > da) porArea[cod] = h
  }
  for (const cod of Object.keys(porArea)) {
    const h = porArea[cod]
    const nome = h.getString('area_nome') || cod
    const resp = String(h.getString('responsavel') || '')
    const n = resp.toLowerCase().trim()
    const semResp =
      !n ||
      n.indexOf('teste') >= 0 ||
      n.indexOf('a definir') >= 0 ||
      n.indexOf('sem nome') >= 0 ||
      n.indexOf('exemplo') >= 0
    if (semResp) {
      faltas.push({
        codigo: 'area_sem_responsavel',
        texto:
          'o encaminhamento ao ' +
          nome +
          ' está sem responsável real' +
          (resp ? ' (cadastro com texto de teste)' : ''),
        dono: 'Fábio (cadastro das áreas)',
      })
    }
    const prazo = h.getString('prazo_em')
    if (prazo) {
      const d = new Date(String(prazo).replace(' ', 'T')).getTime()
      if (!isNaN(d) && d < agoraMs) {
        faltas.push({
          codigo: 'area_atrasada',
          texto: 'o encaminhamento ao ' + nome + ' está com o prazo vencido',
          dono: resp || 'gestor + dono da área',
        })
      }
    }
  }

  const historico = []
  for (const f of hist) {
    historico.push({
      fechamento_id: f.getString('fechamento_id'),
      estado: f.getString('estado'),
      aceite_de_string: f.getString('aceite_de'),
      aceite_em: f.getString('aceite_em'),
      encerrado_em: f.getString('encerrado_em'),
      encerrado_por: f.getString('encerrado_por'),
      motivo_reabertura: f.getString('motivo_reabertura'),
    })
  }

  let aceiteOut = null
  if (atual && atual.getString('aceite_em')) {
    aceiteOut = {
      de: atual.getString('aceite_de'),
      email: atual.getString('aceite_email_de'),
      em: atual.getString('aceite_em'),
      forma: atual.getString('aceite_forma'),
      trecho: atual.getString('aceite_trecho'),
      registrado_por: atual.getString('aceite_registrado_por'),
    }
  }

  return e.json(200, {
    pedido: pedidoId,
    pode_agir: veTudo || ehDono,
    estado: atual ? atual.getString('estado') : 'nao_iniciado',
    fechamento_id: atual ? atual.getString('fechamento_id') : '',
    aceite: aceiteOut,
    encerrado_em: atual ? atual.getString('encerrado_em') : '',
    encerrado_por: atual ? atual.getString('encerrado_por') : '',
    valor_conferido: atual ? Number(atual.get('valor_conferido')) || 0 : 0,
    desconto_abatido: atual ? Number(atual.get('desconto_abatido')) || 0 : 0,
    motivo_reabertura: atual ? atual.getString('motivo_reabertura') : '',
    faltas: faltas,
    pode_encerrar: faltas.length === 0 && vivo,
    historico: historico,
    escrita: false,
  })
})
