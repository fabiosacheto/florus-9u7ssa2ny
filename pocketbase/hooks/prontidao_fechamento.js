// pocketbase/hooks/prontidao_fechamento.js
// T-F5-02 + T-F5-03 (SPEC-5-001) — CARTÃO DE PRONTIDÃO com dados reais. SÓ LÊ.
// Regras: falta nunca vira "regular"; prontidão sempre "a confirmar" (política = T-F5-04);
// valor é do comercial/financeiro (pedido explícito sem permissão = 403 + Trilha);
// ator sem relação com o pedido é bloqueado no servidor. Um hook por arquivo, rotas na raiz.
// T-F5-03 (08/12): pendência de dinheiro aponta para cargo + e-mail do setor Financeiro;
// "Desconto a abater" mostra o valor pago na amostra, abatido no acerto final (não aqui).

routerAdd('GET', '/prontidao-fechamento/pedidos', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver a lista de pedidos.' })
  const papel = String(auth.get('role') || '')
  const minhaArea = String(auth.get('areas') || '')
  const ehComercial = papel === 'vendedor' || papel === 'gestor' || papel === 'admin'
  if (!ehComercial && !minhaArea) {
    return e.json(403, { error: 'Seu papel não tem acesso a esta lista.' })
  }

  function ehProva(id) {
    const p = String(id || '').toUpperCase()
    return (
      p.indexOf('PROVA') === 0 ||
      p.indexOf('DEMO') === 0 ||
      p.indexOf('CP-F') === 0 ||
      p.indexOf('LIMPEZA') === 0 ||
      p.indexOf('TESTE') === 0 ||
      p.indexOf('T5') === 0
    )
  }

  const saida = []
  try {
    const todos = $app.findRecordsByFilter(
      'pedidos',
      "arquivado != true && substituido_por = ''",
      '-updated',
      200,
      0,
    )
    for (const p of todos) {
      const pid = p.getString('pedido_id')
      if (ehProva(pid)) continue
      const vendedorId = p.getString('vendedor_id')
      if (papel === 'vendedor' && vendedorId !== auth.id) continue
      if (!ehComercial) {
        // usuário de ÁREA: só vê o pedido encaminhado a ele, vivo, e nunca o de demonstração
        if (pid.toUpperCase().indexOf('CICLO') === 0) continue
        let tem = false
        try {
          const seg = pid.replace(/'/g, "\\'")
          const segArea = minhaArea.replace(/'/g, "\\'")
          const hs = $app.findRecordsByFilter(
            'handoffs',
            "pedido_id = '" + seg + "' && area = '" + segArea + "' && arquivado != true",
            'area',
            1,
            0,
          )
          tem = hs.length > 0
        } catch (_) {
          tem = false
        }
        if (!tem) continue
      }
      saida.push({
        pedido_id: pid,
        cliente:
          p.getString('nome_fantasia') ||
          p.getString('razao_social') ||
          p.getString('empresa') ||
          '',
        projeto: p.getString('nome_projeto') || '',
      })
    }
  } catch (err) {
    return e.json(500, { error: 'Não consegui listar os pedidos.', detalhe: String(err) })
  }

  // o pedido de ENSAIO não pode ser o padrão da tela de trabalho: os reais vêm primeiro.
  saida.sort(function (a, b) {
    const ea = String(a.pedido_id).toUpperCase().indexOf('CICLO') === 0 ? 1 : 0
    const eb = String(b.pedido_id).toUpperCase().indexOf('CICLO') === 0 ? 1 : 0
    return ea - eb
  })
  return e.json(200, { pedidos: saida })
})

routerAdd('GET', '/prontidao-fechamento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver a prontidão da oportunidade.' })

  const papel = String(auth.get('role') || '')
  const minhaArea = String(auth.get('areas') || '')
  const meuId = auth.id

  function qget(nome) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined ? '' : String(v)
    } catch (_) {
      return ''
    }
  }
  const pedidoId = qget('pedido')
  const querValores = qget('valores') === '1'
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

  // ---------------------------------------------------------------- utilidades locais
  function lista(v) {
    if (!v) return []
    if (Object.prototype.toString.call(v) === '[object Array]') return v
    try {
      const x = JSON.parse(String(v))
      return Object.prototype.toString.call(x) === '[object Array]' ? x : []
    } catch (_) {
      return []
    }
  }
  function objeto(v) {
    if (!v) return {}
    if (typeof v === 'object' && Object.prototype.toString.call(v) !== '[object Array]') return v
    try {
      const x = JSON.parse(String(v))
      return typeof x === 'object' && x !== null ? x : {}
    } catch (_) {
      return {}
    }
  }
  function comoData(v) {
    if (!v) return null
    const d = new Date(String(v).replace(' ', 'T'))
    return isNaN(d.getTime()) ? null : d
  }
  function dois(n) {
    return n < 10 ? '0' + n : String(n)
  }
  function soData(v) {
    const d = comoData(v)
    if (!d) return ''
    return dois(d.getUTCDate()) + '/' + dois(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear()
  }
  function num(v) {
    const n = Number(String(v === null || v === undefined ? '' : v).replace(',', '.'))
    return isNaN(n) ? 0 : n
  }
  function reais(v) {
    const n = num(v)
    const inteiro = Math.floor(Math.abs(n))
    const cent = Math.round((Math.abs(n) - inteiro) * 100)
    const s = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    return 'R$ ' + s + ',' + (cent < 10 ? '0' + cent : String(cent))
  }
  const agora = new Date()
  function diasDesde(v) {
    const d = comoData(v)
    if (!d) return null
    return Math.floor((agora.getTime() - d.getTime()) / 86400000)
  }
  function respDeTeste(nome) {
    const n = String(nome || '').toLowerCase()
    if (!n.trim()) return true
    return (
      n.indexOf('teste') >= 0 ||
      n.indexOf('a definir') >= 0 ||
      n.indexOf('sem nome') >= 0 ||
      n.indexOf('exemplo') >= 0
    )
  }
  function confirmadoDe(en) {
    return !!en.getString('confirmado_em')
  }
  const pedidoSeg = String(pedidoId).replace(/'/g, "\\'")

  // ---------------------------------------------------------------- pedido e permissão
  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  if (pedido.getBool('arquivado') === true) {
    return e.json(410, { error: 'Este pedido está arquivado.' })
  }

  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = !!vendedorId && vendedorId === meuId
  const veTudo = papel === 'gestor' || papel === 'admin'

  let handoffsVivos = []
  try {
    handoffsVivos = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + pedidoSeg + "' && arquivado != true",
      'area',
      100,
      0,
    )
  } catch (_) {
    handoffsVivos = []
  }
  let areaDoUsuario = false
  for (const h of handoffsVivos) {
    if (minhaArea && String(h.getString('area')) === minhaArea) areaDoUsuario = true
  }

  if (!veTudo && !ehDono && !areaDoUsuario) {
    return e.json(403, { error: 'Você não tem acesso a esta oportunidade.' })
  }

  const areaComercialOuFin = minhaArea === 'vendas' || minhaArea === 'financeiro'
  const podeValor = veTudo || ehDono || areaComercialOuFin

  // ---- a trava: pedido explícito de valor sem permissão recebe erro e vai para a Trilha ----
  if (querValores && !podeValor) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', auth.getString('name') || auth.getString('email') || '')
      ev.set('ator_papel', papel || 'area:' + minhaArea)
      ev.set('acao', 'ler_prontidao_valores')
      ev.set('campo', 'valores')
      ev.set('antes', '')
      ev.set('depois', 'valores')
      ev.set(
        'motivo',
        'Tentativa de ver os valores da prontidão sem relação com comercial/financeiro',
      )
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', pedidoId)
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Os valores desta oportunidade são do comercial e do financeiro. Você recebe o cartão sem os valores.',
    })
  }

  // ---------------------------------------------------------------- pendências
  const pendencias = []
  function pend(texto, dono, prazo, codigo) {
    pendencias.push({ texto: texto, dono: dono || '', prazo: prazo || '', codigo: codigo || '' })
  }

  // T-F5-03 (08/12): sem nome de pessoa no Financeiro — a pendência de dinheiro aponta para o CARGO
  // e o E-MAIL do setor, lidos do cadastro da área, para o sistema não parar quando o responsável
  // mudar. Sem e-mail cadastrado, o dono diz que falta cadastro em vez de inventar destino.
  let contatoFin = 'Financeiro (cadastro da área não lido)'
  try {
    const fin = $app.findFirstRecordByData('areas_handoff', 'codigo', 'financeiro')
    const c = fin.getString('responsavel_cargo') || 'Financeiro'
    const em = fin.getString('responsavel_email')
    contatoFin = em ? c + ' (' + em + ')' : c + ' (e-mail do setor não cadastrado)'
  } catch (_) {}

  // ---------------------------------------------------------------- 1. proposta e envio
  let proposta = null
  try {
    const props = $app.findRecordsByFilter(
      'propostas',
      "pedido_id = '" + pedidoSeg + "' && substituido_por = ''",
      '-versao',
      20,
      0,
    )
    for (const p of props) {
      if (p.getString('estado') === 'substituida') continue
      proposta = p
      break
    }
  } catch (err) {
    return e.json(500, { error: 'Não consegui ler a proposta deste pedido.', detalhe: String(err) })
  }

  let envio = null
  if (proposta) {
    try {
      const envs = $app.findRecordsByFilter(
        'envios',
        "pedido_id = '" + pedidoSeg + "'",
        '-enviado_em',
        50,
        0,
      )
      for (const en of envs) {
        if (String(en.getString('documento_id')) !== proposta.getString('proposta_id')) continue
        if (String(en.getString('observacoes') || '').indexOf('DUPLICADO') >= 0) continue
        envio = en
        break
      }
    } catch (_) {
      envio = null
    }
  }

  const gProposta = { chave: 'proposta', estado: 'pendente', resumo: '', linhas: [] }
  if (!proposta) {
    gProposta.linhas.push({ rotulo: 'Proposta', valor: 'Não informado', estado: 'pendente' })
    gProposta.resumo = 'Nenhuma proposta montada para este pedido até agora.'
    pend('Proposta não montada', 'Vendedor do pedido', '', 'proposta_ausente')
  } else {
    const pid = proposta.getString('proposta_id')
    const versao = proposta.getInt('versao') || 1
    const estadoP = proposta.getString('estado') || ''
    const revisadoEm = proposta.getString('revisado_em')
    const validade = proposta.getString('validade_ate')
    gProposta.linhas.push({
      rotulo: 'Proposta',
      valor:
        pid +
        ' · versão ' +
        versao +
        ' · ' +
        (estadoP === 'revisada' || estadoP === 'enviada' ? 'revisada' : estadoP || 'sem estado') +
        (revisadoEm ? ' em ' + soData(revisadoEm) : ''),
      estado: 'comprovado',
    })
    if (validade) {
      const dv = comoData(validade)
      const vencida = !!dv && dv.getTime() < agora.getTime()
      gProposta.linhas.push({
        rotulo: 'Validade da proposta',
        valor: soData(validade) + (vencida ? ' — vencida' : ''),
        estado: vencida ? 'pendente' : 'comprovado',
      })
      if (vencida) {
        pend(
          'Proposta vencida em ' + soData(validade),
          'Vendedor do pedido',
          '',
          'proposta_vencida',
        )
      }
    }
    if (!envio) {
      gProposta.linhas.push({
        rotulo: 'Envio',
        valor: 'Não informado — nenhum envio registrado desta versão',
        estado: 'pendente',
      })
      pend('Envio da proposta não registrado', 'Vendedor do pedido', '', 'envio_ausente')
    } else {
      const confirmado = envio.getString('confirmado_em')
      gProposta.linhas.push({
        rotulo: 'Envio',
        valor:
          envio.getString('envio_id') +
          ' · ' +
          soData(envio.getString('enviado_em')) +
          ' · ' +
          (envio.getString('canal') === 'email' ? 'E-mail' : 'WhatsApp') +
          ' · ' +
          (envio.getString('destinatario') || 'destinatário não informado'),
        estado: 'comprovado',
      })
      gProposta.linhas.push({
        rotulo: 'Recebimento',
        valor: confirmado
          ? 'Confirmado em ' + soData(confirmado)
          : 'Não confirmado — o cliente ainda não confirmou o recebimento',
        estado: confirmado ? 'comprovado' : 'pendente',
      })
      if (!confirmado) {
        const d = diasDesde(envio.getString('enviado_em'))
        pend(
          'Recebimento da proposta não confirmado' +
            (d !== null ? ' (enviado há ' + d + ' dias)' : ''),
          'Vendedor do pedido',
          '',
          'recebimento_nao_confirmado',
        )
      }
    }
    gProposta.resumo =
      gProposta.linhas[0].valor +
      (envio
        ? confirmadoDe(envio)
          ? '. Recebimento confirmado.'
          : '. Recebimento não confirmado.'
        : '. Sem envio registrado.')
    if (podeValor) {
      const tot = objeto(proposta.get('totais'))
      if (tot && (tot.total || tot.formulacao)) {
        gProposta.linhas.push({
          rotulo: 'Valores',
          valor:
            reais(tot.total) +
            (tot.formulacao ? ' — formulação ' + reais(tot.formulacao) : '') +
            (tot.anvisa ? ' · ANVISA ' + reais(tot.anvisa) : ''),
          estado: 'comprovado',
        })
      }
    } else {
      gProposta.linhas.push({
        rotulo: 'Valores',
        valor: 'Não disponíveis para a sua área — ficam com o comercial e o financeiro',
        estado: 'comprovado',
        oculto: true,
      })
    }
    const algumPend = gProposta.linhas.some(function (l) {
      return l.estado === 'pendente'
    })
    gProposta.estado = algumPend ? 'pendente' : 'comprovado'
  }

  // ---------------------------------------------------------------- 2. aceite final
  // T-F5-04 (08/12): o aceite agora EXISTE. Este grupo lê o registro de `fechamentos` em vez de
  // dizer que a regra é futura. Falta continua sendo falta — nunca vira "regular".
  const gAceite = { chave: 'aceite', estado: 'pendente', resumo: '', linhas: [] }
  let fechVivo = null
  let fechEncerrado = null
  try {
    const fs = $app.findRecordsByFilter(
      'fechamentos',
      "pedido_id = '" + pedidoSeg + "'",
      '-created',
      50,
      0,
    )
    for (const f of fs) {
      const est = f.getString('estado')
      if (est === 'encerrado' && !fechEncerrado) fechEncerrado = f
      if (est === 'aceite_registrado' && !fechVivo) fechVivo = f
    }
  } catch (_) {}

  if (fechVivo && fechVivo.getString('aceite_em')) {
    gAceite.estado = 'comprovado'
    gAceite.linhas.push({
      rotulo: 'Aceite final',
      valor:
        fechVivo.getString('fechamento_id') +
        ' · confirmado por ' +
        fechVivo.getString('aceite_de') +
        (fechVivo.getString('aceite_email_de')
          ? ' (' + fechVivo.getString('aceite_email_de') + ')'
          : '') +
        ' em ' +
        soData(fechVivo.getString('aceite_em')) +
        ', por e-mail',
      estado: 'comprovado',
    })
    const tr = fechVivo.getString('aceite_trecho')
    if (tr)
      gAceite.linhas.push({
        rotulo: 'Trecho da mensagem',
        valor: '“' + tr + '”',
        estado: 'comprovado',
      })
    gAceite.linhas.push({
      rotulo: 'Registrado por',
      valor:
        (fechVivo.getString('aceite_registrado_por') || 'não informado') +
        ' em ' +
        soData(fechVivo.getString('aceite_registrado_em')),
      estado: 'comprovado',
    })
    gAceite.resumo = 'Aceite final registrado — o pedido ainda não está encerrado.'
  } else if (fechEncerrado) {
    gAceite.estado = 'comprovado'
    gAceite.linhas.push({
      rotulo: 'Aceite final',
      valor:
        fechEncerrado.getString('fechamento_id') +
        ' · aceite de ' +
        fechEncerrado.getString('aceite_de') +
        ' em ' +
        soData(fechEncerrado.getString('aceite_em')),
      estado: 'comprovado',
    })
    gAceite.resumo =
      'Pedido encerrado em ' +
      soData(fechEncerrado.getString('encerrado_em')) +
      ' por ' +
      fechEncerrado.getString('encerrado_por') +
      '.'
  } else {
    gAceite.linhas.push({
      rotulo: 'Situação',
      valor: 'Não informado — nenhum aceite final registrado',
      estado: 'pendente',
    })
    gAceite.resumo =
      'Ainda não há registro de aceite final. Quem registra é o vendedor dono do pedido ou o gestor, na confirmação por e-mail.'
    pend(
      'Aceite final não registrado',
      'Vendedor do pedido',
      'bloqueia o encerramento',
      'aceite_ausente',
    )
  }

  // ---------------------------------------------------------------- 3. amostra
  const gDinheiro = { chave: 'dinheiro', estado: 'pendente', resumo: '', linhas: [] }
  let aceites = []
  try {
    aceites = $app.findRecordsByFilter(
      'amostras_aceite',
      "pedido_id = '" + pedidoSeg + "'",
      '-created',
      50,
      0,
    )
  } catch (_) {
    aceites = []
  }

  if (aceites.length === 0) {
    gDinheiro.linhas.push({
      rotulo: 'Amostra',
      valor: 'Não informado — nenhum aceite de amostra registrado',
      estado: 'pendente',
    })
    gDinheiro.resumo = 'Nenhuma amostra registrada para este pedido.'
    pend('Amostra não registrada', 'Vendedor do pedido', '', 'amostra_ausente')
  } else {
    const aprovadas = aceites.filter(function (a) {
      return a.getString('estado') === 'aprovada'
    })
    const recusadas = aceites.filter(function (a) {
      return a.getString('estado') === 'recusada'
    })
    const a = aprovadas.length > 0 ? aprovadas[0] : aceites[0]
    gDinheiro.linhas.push({
      rotulo: 'Amostra',
      valor:
        a.getString('aceite_id') +
        ' · ' +
        (a.getString('estado') || 'sem estado') +
        (a.getString('descricao') ? ' · ' + a.getString('descricao') : ''),
      estado: a.getString('estado') === 'aprovada' ? 'comprovado' : 'pendente',
    })
    const semLote = !a.getString('lote') || !a.getString('validade')
    gDinheiro.linhas.push({
      rotulo: 'Lote e validade',
      valor: semLote
        ? 'Não informados' +
          (!a.getString('lote') ? ' · lote' : '') +
          (!a.getString('validade') ? ' · validade' : '')
        : 'Lote ' + a.getString('lote') + ' · validade ' + soData(a.getString('validade')),
      estado: semLote ? 'pendente' : 'comprovado',
    })
    if (semLote) {
      pend(
        'Lote e validade da amostra ' + a.getString('aceite_id') + ' não informados',
        'Vendedor do pedido',
        '',
        'lote_validade',
      )
    }
    if (recusadas.length > 0) {
      gDinheiro.linhas.push({
        rotulo: 'Recusas',
        valor:
          recusadas.length === 1
            ? '1 amostra recusada pelo cliente'
            : recusadas.length + ' amostras recusadas',
        estado: 'pendente',
      })
    }

    // divergência entre as DUAS fontes de amostra: a tabela dentro da proposta e o aceite
    if (proposta) {
      const naProposta = lista(proposta.get('amostras'))
      const aprovadasNaProposta = naProposta.filter(function (x) {
        return x && x.aprovada === true
      })
      if (naProposta.length > 0 && aprovadasNaProposta.length === 0 && aprovadas.length > 0) {
        gDinheiro.linhas.push({
          rotulo: 'Divergência',
          valor:
            'A tabela dentro da proposta marca as amostras como não aprovadas, mas existe o aceite ' +
            aprovadas[0].getString('aceite_id') +
            ' aprovado. As duas fontes precisam ser conferidas.',
          estado: 'divergente',
        })
        gDinheiro.estado = 'divergente'
        pend(
          'Amostra aprovada no aceite e não aprovada dentro da proposta',
          'Vendedor do pedido',
          '',
          'amostra_divergente',
        )
      }
    }
  }

  // ------------------------------------------------ DINHEIRO (independente de haver amostra)
  // ACHADO DO TDD (08/12/2026): este bloco vivia DENTRO do `else` da amostra, então um pedido com
  // cobrança e pagamento mas SEM amostra registrada não mostrava dinheiro nenhum — o cartão ficava
  // mudo justamente onde havia valor a conferir. Agora ele roda sempre.
  let cobrancas = []
  try {
    cobrancas = $app.findRecordsByFilter(
      'cobrancas',
      "pedido_id = '" + pedidoSeg + "'",
      '-created',
      20,
      0,
    )
  } catch (_) {
    cobrancas = []
  }

  if (cobrancas.length === 0) {
    gDinheiro.linhas.push({
      rotulo: 'Cobrança',
      valor: 'Não informado — nenhuma cobrança registrada',
      estado: 'pendente',
    })
  } else {
    const cob = cobrancas[0]
    const vCobrado = num(cob.get('valor'))
    const estCob = cob.getString('estado') || ''
    gDinheiro.linhas.push({
      rotulo: 'Cobrança',
      valor: podeValor
        ? cob.getString('cobranca_id') + ' · ' + reais(vCobrado) + ' · ' + estCob
        : cob.getString('cobranca_id') + ' · ' + estCob + ' · valor não disponível para a sua área',
      estado: estCob === 'confirmada' ? 'comprovado' : 'pendente',
      oculto: !podeValor,
    })

    let movs = []
    try {
      movs = $app.findRecordsByFilter(
        'movimentos_cobranca',
        "pedido_id = '" + pedidoSeg + "'",
        '-created',
        20,
        0,
      )
    } catch (_) {
      movs = []
    }

    if (movs.length === 0) {
      gDinheiro.linhas.push({
        rotulo: 'Pagamento',
        valor: 'Não confirmado — nenhum pagamento registrado',
        estado: 'pendente',
      })
      pend(
        podeValor
          ? 'Pagamento de ' +
              reais(vCobrado) +
              ' não registrado (' +
              cob.getString('cobranca_id') +
              ')'
          : 'Pagamento da amostra não registrado (' + cob.getString('cobranca_id') + ')',
        contatoFin,
        '',
        'pagamento_ausente',
      )
      gDinheiro.linhas.push({
        rotulo: 'Envio da amostra',
        valor: 'Não liberado — depende do pagamento confirmado',
        estado: 'pendente',
      })
    } else {
      let ultimo = movs[0]
      for (const m of movs) {
        const dm = comoData(m.getString('registrado_em') || m.getString('created'))
        const du = comoData(ultimo.getString('registrado_em') || ultimo.getString('created'))
        if (dm && du && dm.getTime() > du.getTime()) ultimo = m
      }
      const vPago = num(ultimo.get('valor'))
      const forma = ultimo.getString('forma') || ultimo.getString('tipo') || ''
      const diferenca = vPago - vCobrado
      const temDif = Math.abs(diferenca) > 0.009
      gDinheiro.linhas.push({
        rotulo: 'Pagamento',
        valor: podeValor
          ? forma.toUpperCase() +
            ' de ' +
            reais(vPago) +
            ' em ' +
            soData(
              ultimo.getString('data_pagamento') ||
                ultimo.getString('registrado_em') ||
                ultimo.getString('created'),
            )
          : 'Registrado · valores não disponíveis para a sua área',
        estado: temDif ? 'divergente' : 'comprovado',
        oculto: !podeValor,
      })
      if (temDif) {
        if (podeValor) {
          gDinheiro.linhas.push({
            rotulo: 'Divergência',
            valor:
              'Cobrado ' +
              reais(vCobrado) +
              ' e recebido ' +
              reais(vPago) +
              ' — diferença de ' +
              reais(Math.abs(diferenca)) +
              '. Não conciliado: vira pendência, não ajuste.',
            estado: 'divergente',
          })
        }
        gDinheiro.estado = 'divergente'
        pend(
          podeValor
            ? 'Divergência de ' + reais(Math.abs(diferenca)) + ' no pagamento da amostra'
            : 'Divergência no pagamento da amostra',
          contatoFin,
          soData(ultimo.getString('prazo_em')),
          'pagamento_divergente',
        )
      }
    }

    // DESCONTO A ABATER (champion 30/11, confirmado 08/12): o valor pago na amostra volta como
    // desconto no ACERTO FINAL, antes da saída das mercadorias. Registrar o direito NÃO é abater:
    // o cartão mostra quanto há para abater; quem abate é o fechamento (T-F5-04).
    try {
      const descontoPrevisto = cob.getBool('reembolso_previsto') === true
      let desconto = num(cob.get('valor_pago'))
      if (desconto <= 0) {
        for (const m of movs) {
          if (m.getString('tipo') === 'pagamento') desconto = num(m.get('valor'))
        }
      }
      if (descontoPrevisto && desconto > 0) {
        gDinheiro.linhas.push({
          rotulo: 'Desconto a abater',
          valor: podeValor
            ? reais(desconto) + ' · abatido no acerto final, antes da saída das mercadorias'
            : 'Desconto registrado · valor não disponível para a sua área',
          estado: 'comprovado',
          oculto: !podeValor,
        })
      } else if (descontoPrevisto) {
        gDinheiro.linhas.push({
          rotulo: 'Desconto a abater',
          valor: 'Desconto registrado sem pagamento — não há valor a abater',
          estado: 'pendente',
        })
        pend(
          'Desconto da amostra sem pagamento (' + cob.getString('cobranca_id') + ')',
          contatoFin,
          '',
          'desconto_sem_pagamento',
        )
      } else if (estCob === 'confirmada' && desconto > 0) {
        gDinheiro.linhas.push({
          rotulo: 'Desconto a abater',
          valor: 'Nenhum desconto registrado — decidir com o Financeiro se será abatido',
          estado: 'pendente',
        })
        pend(
          'Pagamento (' + cob.getString('cobranca_id') + ') sem desconto registrado',
          contatoFin,
          '',
          'desconto_nao_registrado',
        )
      }
    } catch (err) {
      gDinheiro.linhas.push({
        rotulo: 'Desconto a abater',
        valor: 'Não foi possível ler o desconto: ' + String(err),
        estado: 'pendente',
      })
    }
  }

  if (gDinheiro.estado !== 'divergente') {
    const temPend = gDinheiro.linhas.some(function (l) {
      return l.estado === 'pendente'
    })
    gDinheiro.estado = temPend ? 'pendente' : 'comprovado'
  }
  gDinheiro.resumo = gDinheiro.linhas[0].valor

  // ---------------------------------------------------------------- 4. áreas que recebem
  const gAreas = { chave: 'areas', estado: 'pendente', resumo: '', linhas: [] }
  const nomeArea = {}
  try {
    const ativas = $app.findRecordsByFilter('areas_handoff', 'ativo = true', 'ordem', 100, 0)
    for (const a of ativas) nomeArea[a.getString('codigo')] = a.getString('nome')
  } catch (_) {}

  if (handoffsVivos.length === 0) {
    gAreas.linhas.push({
      rotulo: 'Encaminhamentos',
      valor: 'Não informado — nenhuma área recebeu este pedido ainda',
      estado: 'pendente',
    })
    gAreas.resumo = 'Nenhum encaminhamento registrado.'
    pend('Nenhuma área recebeu o pedido', 'Vendedor do pedido', '', 'handoff_ausente')
  } else {
    const porArea = {}
    for (const h of handoffsVivos) {
      const cod = String(h.getString('area'))
      const atual = porArea[cod]
      if (!atual) {
        porArea[cod] = h
        continue
      }
      const dh = comoData(h.getString('enviado_em') || h.getString('created'))
      const da = comoData(atual.getString('enviado_em') || atual.getString('created'))
      if (dh && da && dh.getTime() > da.getTime()) porArea[cod] = h
    }
    let algumPend = false
    let algumDiv = false
    const chaves = Object.keys(porArea)
    for (const cod of chaves) {
      const h = porArea[cod]
      const nome = h.getString('area_nome') || nomeArea[cod] || cod
      const est = h.getString('estado') || ''
      const resp = h.getString('responsavel') || ''
      const prazo = h.getString('prazo_em')
      const dv = comoData(prazo)
      const atrasado = !!dv && dv.getTime() < agora.getTime()
      const semResp = respDeTeste(resp)
      let estLinha = 'comprovado'
      let txt = ''
      if (semResp) {
        estLinha = 'pendente'
        txt = resp
          ? 'responsável "' + resp + '" parece texto de teste — confirmar o nome'
          : 'responsável não informado'
        pend(
          'Responsável do ' +
            nome +
            ' não informado' +
            (resp ? ' (cadastro com texto de teste)' : ''),
          'Fábio (cadastro das áreas)',
          'impede o encaminhamento a essa área',
          'responsavel_area',
        )
      } else {
        txt = 'responsável ' + resp
      }
      if (atrasado) {
        estLinha = 'divergente'
        txt += ' · prazo vencido em ' + soData(prazo)
        pend(
          'Encaminhamento ao ' + nome + ' com prazo vencido em ' + soData(prazo),
          resp || 'gestor + dono da área',
          'escalar',
          'handoff_atrasado',
        )
      } else if (prazo) {
        txt += ' · prazo ' + soData(prazo)
      }
      if (est === 'recusado') {
        estLinha = 'divergente'
        txt +=
          ' · RECUSADO' + (h.getString('motivo_recusa') ? ': ' + h.getString('motivo_recusa') : '')
        pend(
          'Encaminhamento recusado pelo ' + nome,
          'Vendedor do pedido',
          'volta ao responsável',
          'handoff_recusado',
        )
      }
      if (estLinha === 'pendente') algumPend = true
      if (estLinha === 'divergente') algumDiv = true
      gAreas.linhas.push({
        rotulo: nome,
        valor: (est === 'aceito' ? 'aceito' : est || 'sem estado') + (txt ? ' · ' + txt : ''),
        estado: estLinha,
      })
    }
    gAreas.estado = algumDiv ? 'divergente' : algumPend ? 'pendente' : 'comprovado'
    gAreas.resumo =
      chaves.length === 1
        ? 'Uma área recebeu este pedido.'
        : chaves.length + ' áreas receberam este pedido.'
  }

  // ---------------------------------------------------------------- próxima ação
  let proxima = null
  try {
    const fs = $app.findRecordsByFilter(
      'followups',
      "pedido_id = '" + pedidoSeg + "' && estado = 'aberta'",
      'prazo_em',
      5,
      0,
    )
    if (fs.length > 0) {
      const f = fs[0]
      const prazo = f.getString('prazo_em')
      const d = comoData(prazo)
      const atrasada = !!d && d.getTime() < agora.getTime()
      proxima = {
        followup_id: f.getString('followup_id'),
        proxima_acao: f.getString('proxima_acao') || '',
        prazo_em: d ? d.toISOString() : '',
        atrasada: atrasada,
        dias_atraso: atrasada ? Math.abs(diasDesde(prazo) || 0) : 0,
      }
    }
  } catch (_) {
    proxima = null
  }

  const total = pendencias.length
  return e.json(200, {
    pedido: {
      pedido_id: pedidoId,
      cliente:
        pedido.getString('nome_fantasia') ||
        pedido.getString('razao_social') ||
        pedido.getString('empresa') ||
        '',
      razao_social: pedido.getString('razao_social') || pedido.getString('empresa') || '',
      projeto: pedido.getString('nome_projeto') || '',
      estado: pedido.getString('estado') || '',
      contato: pedido.getString('contato_nome') || pedido.getString('contato') || '',
    },
    eu: { papel: papel, area: minhaArea, pode_valor: podeValor },
    proposta_id: proposta ? proposta.getString('proposta_id') : '',
    proposta_versao: proposta ? proposta.getInt('versao') || 1 : 0,
    envio_id: envio ? envio.getString('envio_id') : '',
    grupos: [gProposta, gAceite, gDinheiro, gAreas],
    pendencias: pendencias,
    prontidao: fechEncerrado ? 'encerrado' : 'a confirmar',
    prontidao_nota: fechEncerrado
      ? 'Pedido encerrado em ' +
        soData(fechEncerrado.getString('encerrado_em')) +
        ' por ' +
        (fechEncerrado.getString('encerrado_por') || 'quem tinha alçada') +
        '. Reabrir exige motivo e fica registrado.'
      : total === 0
        ? 'Nenhuma falta identificada nos quatro grupos. Encerrar é decisão de quem tem alçada — o botão fica no bloco Fechamento.'
        : total +
          (total === 1 ? ' pendência impede' : ' pendências impedem') +
          ' afirmar que o pedido está pronto para fechar. O sistema não decide isso sozinho.',
    proxima_acao: proxima,
    gerado_em: agora.toISOString(),
    escrita: false,
  })
})
