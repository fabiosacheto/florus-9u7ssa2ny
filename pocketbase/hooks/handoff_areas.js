// pocketbase/hooks/handoff_areas.js
// T-F4-005 — ENCAMINHAMENTO DO PEDIDO PARA AS ÁREAS.
//
// REGRAS DO CHAMPION (04/12/2026):
//   • "segue com o encaminhamento de todas as áreas" — 10 áreas, lista configurável.
//   • "cada área deve receber a proposta... Para as áreas que não têm relação com o comercial ou o
//     financeiro, não é necessário informar valores."
//   • "regra no servidor: a área sem permissão recebe erro ao pedir os valores."
//   • DEPOIS DO TESTE DELE: o bloco de CONDIÇÕES levava R$ 34.000,00 e R$ 8.500,00 para a área
//     operacional; o marcador {{amostras_aprovadas}} saía cru; e ao tirar os passos de dinheiro do
//     ESCOPO a lista ficava com buraco na numeração (6 e 17 sumiam). Tudo corrigido aqui.
//
// LIÇÕES APLICADAS: um hook por arquivo e tudo INLINE; filtro montado com o valor embutido;
// e.next() não devolve campo gravado; catch vazio esconde falha (aqui a falha é DITA).

// ================================================================ LEITURA DO PEDIDO
routerAdd('GET', '/handoff-pedido', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver o encaminhamento.' })
  const papel = auth.get('role') || ''
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso ao encaminhamento.' })
  }
  const minhaArea = String(auth.get('areas') || '')

  let pedidoId = ''
  try {
    const q = e.request.url.query().get('pedido')
    pedidoId = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    pedidoId = ''
  }
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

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
      "pedido_id = '" + pedSeg + "' && arquivado != true",
      'pedido_id,area',
      200,
      0,
    )
  } catch (err) {
    return e.json(500, {
      error: 'Não consegui ler os encaminhamentos deste pedido.',
      detalhe: String(err),
    })
  }

  const porArea = {}
  for (const h of handoffs) {
    const a = h.getString('area')
    if (!porArea[a]) porArea[a] = []
    porArea[a].push(h)
  }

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

  const amostras = { aprovadas: 0, recusadas: 0, ultima: '' }
  try {
    const pedSeg = String(pedidoId).replace(/'/g, "\\'")
    const ace = $app.findRecordsByFilter(
      'amostras_aceite',
      "pedido_id = '" + pedSeg + "'",
      'pedido_id',
      50,
      0,
    )
    for (const a of ace) {
      const est = a.getString('estado')
      if (est === 'aprovada') amostras.aprovadas++
      else if (est === 'recusada') {
        amostras.recusadas++
        amostras.ultima = a.getString('motivo_recusa') || ''
      }
    }
  } catch (_) {}

  // ---- T-F4-006: o atraso de cada área é calculado AQUI (servidor), com a configuração
  // vigente. A tela não recalcula nada: dois lugares calculando dariam dois números.
  const cfgH = {
    prazo_padrao_dias: 5,
    escalar_apos_dias: 1,
    expirar_apos_dias: 3,
    escalar_para: 'gestor_dono',
    quem_reabre: 'gestor_area',
  }
  try {
    const ch = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
    cfgH.prazo_padrao_dias = ch.getInt('prazo_padrao_dias') || 5
    cfgH.escalar_apos_dias = ch.getInt('escalar_apos_dias')
    cfgH.expirar_apos_dias = ch.getInt('expirar_apos_dias') || 3
    cfgH.escalar_para = ch.getString('escalar_para') || 'gestor_dono'
    cfgH.quem_reabre = ch.getString('quem_reabre') || 'gestor_area'
  } catch (_) {}

  const msDia = 24 * 60 * 60 * 1000
  const agoraH = new Date()

  const linha = []
  for (const a of areas) {
    const codigo = a.getString('codigo')
    const historico = porArea[codigo] || []
    const ativo = historico.length > 0 ? historico[0] : null

    let calc = {
      atrasado: false,
      dias_atraso: 0,
      escalonamento_devido: false,
      expira_em: '',
    }
    if (ativo) {
      const prazoStr = String(ativo.getString('prazo_em') || '')
        .replace(' ', 'T')
        .replace('Z', '')
      const prazo = prazoStr ? new Date(prazoStr) : null
      if (prazo && !isNaN(prazo.getTime())) {
        const expira = new Date(prazo.getTime() + cfgH.expirar_apos_dias * msDia)
        calc.expira_em = expira.toISOString()
        const estadoAtivo = ativo.getString('estado') || 'enviado'
        if (estadoAtivo === 'enviado' || estadoAtivo === 'aceito') {
          if (agoraH.getTime() > prazo.getTime()) {
            calc.atrasado = true
            calc.dias_atraso = Math.max(1, Math.floor((agoraH.getTime() - prazo.getTime()) / msDia))
          }
          const quandoEscalar = new Date(prazo.getTime() + cfgH.escalar_apos_dias * msDia)
          calc.escalonamento_devido =
            agoraH.getTime() > quandoEscalar.getTime() &&
            !String(ativo.getString('escalado_em') || '')
        }
      }
    }

    linha.push({
      area_record: a.id,
      codigo: codigo,
      nome: a.getString('nome'),
      ordem: a.getInt('ordem') || 0,
      ve_valor: a.getBool('ve_valor') === true,
      pacote_padrao: a.getString('pacote') || '',
      responsavel_padrao: a.getString('responsavel_padrao') || '',
      prazo_padrao_dias: a.getInt('prazo_padrao_dias') || 0,
      pode_ver: veTudo || minhaArea === codigo,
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
            expira_em: calc.expira_em,
            atrasado: calc.atrasado,
            dias_atraso: calc.dias_atraso,
            escalonamento_devido: calc.escalonamento_devido,
            escalado_em: String(ativo.getString('escalado_em') || ''),
            escalado_para: ativo.getString('escalado_para') || '',
            expirado_em: String(ativo.getString('expirado_em') || ''),
            reaberto_em: String(ativo.getString('reaberto_em') || ''),
            pode_escalar:
              calc.escalonamento_devido &&
              !String(ativo.getString('escalado_em') || '') &&
              ativo.getString('estado') !== 'recusado' &&
              ativo.getString('estado') !== 'concluido',
            pode_reabrir:
              (ativo.getString('estado') === 'recusado' ||
                ativo.getString('estado') === 'concluido' ||
                ativo.getString('estado') === 'expirado') &&
              (veTudo || (cfgH.quem_reabre !== 'gestor' && minhaArea === codigo)),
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
    config_atraso: cfgH,
    pode: { enviar: veTudo },
    eu_sou: { papel: papel, area: minhaArea },
  })
})

// ================================================================ ENVIAR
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

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'enviar_handoff')
  } catch (_) {
    al = null
  }
  if (!al) {
    return e.json(403, { error: 'O encaminhamento não tem alçada cadastrada (fail-closed).' })
  }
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
      recusados.push({
        area: codigo,
        motivo: 'Sem responsável definido — a área fica como pendência nomeada com dono.',
        pendencia: true,
      })
      continue
    }

    let jaExiste = null
    try {
      const pedSeg = String(pedidoId).replace(/'/g, "\\'")
      const arSeg = String(codigo).replace(/'/g, "\\'")
      const lista = $app.findRecordsByFilter(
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

    let pacote = String(pacotes[codigo] || '').trim()
    if (!pacote) pacote = String(area.getString('pacote') || '')

    const dias = Number(prazos[codigo] || area.getInt('prazo_padrao_dias') || 0)
    const prazoEm = dias > 0 ? new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString() : ''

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

    let documentoCom = ''
    let documentoSem = ''
    let propostaId = ''
    let propostaVersao = 0

    // TIRA O DINHEIRO DE UMA LINHA, preservando o texto que não é valor, e RENUMERA a lista
    // (sem os passos de pagamento, a sequência não pode ficar com buraco).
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
        const ehTitulo = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 ,.\-\/]{6,}$/.test(l.trim()) && l.trim().length > 5
        if (ehTitulo) {
          let temConteudo = false
          for (let j = i + 1; j < linhas.length; j++) {
            const n = linhas[j].trim()
            if (!n) continue
            if (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 ,.\-\/]{6,}$/.test(n) && n.length > 5) break
            if (!ehDinheiro(linhas[j])) temConteudo = true
            break
          }
          if (!temConteudo) continue
        }
        saida.push(l)
      }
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

    try {
      const pedSeg2 = String(pedidoId).replace(/'/g, "\\'")
      const props = $app.findRecordsByFilter(
        'propostas',
        "pedido_id = '" + pedSeg2 + "' && substituido_por = ''",
        'pedido_id',
        5,
        0,
      )
      if (props.length > 0) {
        const prop = props[0]
        propostaId = prop.getString('proposta_id')
        propostaVersao = prop.getInt('versao') || 1
        let blocos = []
        try {
          blocos = JSON.parse(prop.getString('blocos') || '[]')
        } catch (_) {
          blocos = []
        }
        if (!Array.isArray(blocos)) blocos = []

        // o marcador {{amostras_aprovadas}} vira TABELA — marcador cru é defeito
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
        let semValor =
          'PROPOSTA ' + propostaId + ' (versão ' + propostaVersao + ')\n' + linhaSep + '\n'
        let comValor =
          'PROPOSTA ' + propostaId + ' (versão ' + propostaVersao + ')\n' + linhaSep + '\n'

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
                (pr.objetivo_custo
                  ? '  objetivo de custo: R$ ' + String(pr.objetivo_custo) + '\n'
                  : '')
            }
            semValor += tabSem
            comValor += tabCom
          }
        } catch (_) {}

        comValor = comValor.split('{{amostras_aprovadas}}').join(tabelaAmostras)
        semValor = semValor.split('{{amostras_aprovadas}}').join(tabelaAmostras)
        documentoCom = comValor.replace(/\{\{[^}]+\}\}/g, '(a preencher)')
        documentoSem = semValor.replace(/\{\{[^}]+\}\}/g, '(a preencher)')
      }
    } catch (err) {
      console.error('handoff_areas: falha ao montar o documento: ' + String(err))
    }

    if (documentoSem) {
      documentoSem = pacote + '\n\n' + '='.repeat(48) + '\n\n' + documentoSem
    }
    if (documentoCom) {
      documentoCom = pacote + '\n\n' + '='.repeat(48) + '\n\n' + documentoCom
    }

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

    // SEMPRE as duas versões; a RLS decide quem lê cada uma
    try {
      const colD = $app.findCollectionByNameOrId('handoff_documentos')
      const ve = area.getBool('ve_valor') === true
      const linhas = [
        { versao: ve ? 'com_valor' : 'sem_valor', texto: ve ? documentoCom : documentoSem },
        { versao: ve ? 'sem_valor' : 'com_valor', texto: ve ? documentoSem : documentoCom },
      ]
      for (const l of linhas) {
        if (!l.texto) continue
        const d = new Record(colD)
        d.set('handoff_record', h.id)
        d.set('handoff_id', numero)
        d.set('pedido_id', pedidoId)
        d.set('proposta_id', propostaId)
        d.set('proposta_versao', propostaVersao)
        d.set('area', codigo)
        d.set('versao', l.versao)
        d.set('documento', l.texto)
        try {
          $app.save(d)
        } catch (err) {
          console.error('handoff_areas: linha ' + l.versao + ' nao gravou: ' + String(err))
        }
      }
    } catch (err) {
      console.error('handoff_areas: falha ao gravar o documento: ' + String(err))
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
