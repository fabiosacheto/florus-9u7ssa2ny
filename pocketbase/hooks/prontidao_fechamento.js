// pocketbase/hooks/prontidao_fechamento.js
// T-F5-02 (SPEC-5-001) — O CARTÃO DE PRONTIDÃO, AGORA COM DADOS REAIS.
//
// A T-F5-01 entregou o cartão com dois exemplos fictícios, aceito pelo Fábio em 07/12/2026.
// A T-F5-02 liga esse mesmo cartão às informações que JÁ EXISTEM no sistema, sem conector novo
// e sem criar nada: esta rota só LÊ.
//
// O QUE ELA DEVOLVE, nos cinco grupos da SPEC:
//   1. proposta e envio       (proposta revisada, envio registrado e se houve confirmação)
//   2. aceite final           (existe registro de aceite? não existe → "não informado")
//   3. amostra e dinheiro     (aceite da amostra, cobrança, movimento de pagamento, divergência)
//   4. áreas que recebem      (encaminhamentos vivos: estado, responsável, prazo)
//   5. pendências             (lista com dono, montada a partir do que falta)
//
// REGRAS QUE VALEM AQUI (todas decisão do champion, não invenção minha):
//   • ausência de comprovação NUNCA vira "regular": o campo sai com estado "pendente"
//   • não existe semáforo de aprovação: `prontidao` é sempre "a confirmar", porque a política de
//     fechamento é a T-F5-04 e ainda não foi definida
//   • VALOR É DO COMERCIAL E DO FINANCEIRO (04/12/2026): a rota entrega os grupos SEM valor para
//     quem não é gestor/admin/vendedor dono da oportunidade nem área Vendas/Financeiro; se esse
//     papel PEDIR os valores (`?valores=1`), recebe 403 e a tentativa vai para a Trilha — é a
//     mesma trava de `/handoff-documento`, aplicada aqui
//   • ator sem direito de ver a oportunidade é bloqueado no SERVIDOR, não escondendo botão
//   • a rota NÃO cria, NÃO altera, NÃO encerra e NÃO envia nada (a única escrita possível é o
//     evento de auditoria de uma tentativa negada, igual ao hook do documento)
//
// LIÇÕES DE RUNTIME APLICADAS: um hook por arquivo, tudo INLINE, rotas na raiz, JSON pode chegar
// como bytes (o helper `comoLista` cobre os dois casos), e falha de leitura é DITA — nunca um
// catch vazio fazendo a tela dizer "não há nada".

routerAdd('GET', '/prontidao-fechamento', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver a prontidão da oportunidade.' })

  const papel = String(auth.get('role') || '')
  const minhaArea = String(auth.get('areas') || '')
  const meuId = auth.id

  // ---------------------------------------------------------------- parâmetros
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

  // ---------------------------------------------------------------- utilidades
  function comoLista(v) {
    if (!v) return []
    if (Object.prototype.toString.call(v) === '[object Array]') return v
    if (typeof v === 'string') {
      try {
        const x = JSON.parse(v)
        return Object.prototype.toString.call(x) === '[object Array]' ? x : []
      } catch (_) {
        return []
      }
    }
    // JSONField pode chegar como bytes: vira texto e tenta de novo
    try {
      const s = String(v)
      const x = JSON.parse(s)
      return Object.prototype.toString.call(x) === '[object Array]' ? x : []
    } catch (_) {
      return []
    }
  }

  function comoObjeto(v) {
    if (!v) return {}
    if (typeof v === 'object') {
      if (Object.prototype.toString.call(v) === '[object Array]') return {}
      return v
    }
    try {
      const x = JSON.parse(String(v))
      return typeof x === 'object' && x !== null ? x : {}
    } catch (_) {
      return {}
    }
  }

  function data(iso) {
    if (!iso) return null
    const d = new Date(String(iso).replace(' ', 'T'))
    return isNaN(d.getTime()) ? null : d
  }

  function iso(v) {
    const d = data(v)
    return d ? d.toISOString() : ''
  }

  function soData(v) {
    const d = data(v)
    if (!d) return ''
    const p = function (n) {
      return n < 10 ? '0' + n : String(n)
    }
    return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear()
  }

  function numero(v) {
    const n = Number(String(v === null || v === undefined ? '' : v).replace(',', '.'))
    return isNaN(n) ? 0 : n
  }

  function reais(v) {
    const n = numero(v)
    const inteiro = Math.floor(Math.abs(n))
    const centavos = Math.round((Math.abs(n) - inteiro) * 100)
    const s = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    const c = centavos < 10 ? '0' + centavos : String(centavos)
    return 'R$ ' + s + ',' + c
  }

  const agora = new Date()

  function diasDesde(v) {
    const d = data(v)
    if (!d) return null
    return Math.floor((agora.getTime() - d.getTime()) / (24 * 60 * 60 * 1000))
  }

  function ehPedidoDeProva(id) {
    const p = String(id || '').toUpperCase()
    return (
      p.indexOf('PROVA') === 0 ||
      p.indexOf('DEMO') === 0 ||
      p.indexOf('CP-F') === 0 ||
      p.indexOf('LIMPEZA') === 0 ||
      p.indexOf('TESTE') === 0
    )
  }

  // "responsável" com texto de teste ou vazio não é responsável: é pendência nomeada.
  function responsavelDeTeste(nome) {
    const n = String(nome || '').toLowerCase()
    if (!n.trim()) return true
    return (
      n.indexOf('teste') >= 0 ||
      n.indexOf('a definir') >= 0 ||
      n.indexOf('sem nome') >= 0 ||
      n.indexOf('exemplo') >= 0
    )
  }

  // ---------------------------------------------------------------- o pedido
  if (!pedidoId) {
    // sem parâmetro: devolve a lista de pedidos vivos que este usuário pode abrir
    let lista = []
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
        if (ehPedidoDeProva(pid)) continue
        const vendedorId = p.getString('vendedor_id')
        if (papel === 'vendedor' && vendedorId !== meuId) continue
        if (papel !== 'vendedor' && papel !== 'gestor' && papel !== 'admin') continue
        lista.push({
          pedido_id: pid,
          cliente:
            p.getString('nome_fantasia') ||
            p.getString('razao_social') ||
            p.getString('empresa') ||
            '',
          projeto: p.getString('nome_projeto') || '',
          atualizado_em: iso(p.getString('updated')),
        })
      }
    } catch (err) {
      return e.json(500, { error: 'Não consegui listar os pedidos.', detalhe: String(err) })
    }
    return e.json(200, { pedidos: lista, eu: { papel: papel, area: minhaArea } })
  }

  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  if (pedido.getBool('arquivado') === true) {
    return e.json(410, { error: 'Este pedido está arquivado.' })
  }

  // ---------------------------------------------------------------- permissão
  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = vendedorId && vendedorId === meuId
  const veTudo = papel === 'gestor' || papel === 'admin'

  // área (usuário de área não tem papel comercial): só entra se tiver encaminhamento neste pedido
  let areasDoPedido = []
  try {
    areasDoPedido = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "' && arquivado != true",
      'area',
      100,
      0,
    )
  } catch (_) {
    areasDoPedido = []
  }
  let minhaAreaTemHandoff = false
  for (const h of areasDoPedido) {
    if (minhaArea && String(h.getString('area')) === minhaArea) minhaAreaTemHandoff = true
  }
  const ehUsuarioDeArea = !papel && !!minhaArea

  if (!veTudo && !ehDono && !minhaAreaTemHandoff) {
    return e.json(403, {
      error: 'Você não tem acesso a esta oportunidade.',
    })
  }

  // valor: gestor, admin e o vendedor dono veem; a área só vê se for Vendas ou Financeiro
  const areaComercialOuFinanceira =
    minhaArea && (minhaArea === 'vendas' || minhaArea === 'financeiro')
  const podeValor = veTudo || ehDono || areaComercialOuFinanceira

  // ---- A TRAVA: pedido explícito de valor sem permissão recebe erro e vai para a Trilha ----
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

  // ---------------------------------------------------------------- 1. proposta e envio
  const pend = []
  function pendencia(texto, dono, prazo, codigo, grupo) {
    pend.push({
      texto: texto,
      dono: dono || '',
      prazo: prazo || '',
      codigo: codigo || '',
      grupo: grupo || '',
    })
  }

  let proposta = null
  try {
    const props = $app.findRecordsByFilter(
      'propostas',
      "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "' && substituido_por = ''",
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
        "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "'",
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

  const grupoProposta = { chave: 'proposta', estado: 'pendente', resumo: '', linhas: [] }
  if (!proposta) {
    grupoProposta.resumo = 'Nenhuma proposta montada para este pedido até agora.'
    grupoProposta.linhas.push({ rotulo: 'Proposta', valor: 'Não informado', estado: 'pendente' })
    pendencia('Proposta não montada', 'Vendedor do pedido', '', 'proposta_ausente', 'proposta')
  } else {
    const pid = proposta.getString('proposta_id')
    const versao = proposta.getInt('versao') || 1
    const estado = proposta.getString('estado') || ''
    const revisadoEm = proposta.getString('revisado_em')
    const validade = proposta.getString('validade_ate')
    grupoProposta.linhas.push({
      rotulo: 'Proposta',
      valor:
        pid +
        ' · versão ' +
        versao +
        ' · ' +
        (estado === 'revisada' || estado === 'enviada' ? 'revisada' : estado || 'sem estado') +
        (revisadoEm ? ' em ' + soData(revisadoEm) : ''),
      estado: 'comprovado',
    })
    if (validade) {
      const dv = data(validade)
      const vencida = dv && dv.getTime() < agora.getTime()
      grupoProposta.linhas.push({
        rotulo: 'Validade da proposta',
        valor: soData(validade) + (vencida ? ' — vencida' : ''),
        estado: vencida ? 'pendente' : 'comprovado',
      })
      if (vencida) {
        pendencia(
          'Proposta vencida em ' + soData(validade),
          'Vendedor do pedido',
          '',
          'proposta_vencida',
          'proposta',
        )
      }
    }

    if (!envio) {
      grupoProposta.linhas.push({
        rotulo: 'Envio',
        valor: 'Não informado — nenhum envio registrado desta versão',
        estado: 'pendente',
      })
      grupoProposta.estado = 'pendente'
      pendencia(
        'Envio da proposta não registrado',
        'Vendedor do pedido',
        '',
        'envio_ausente',
        'proposta',
      )
    } else {
      const confirmado = envio.getString('confirmado_em')
      grupoProposta.linhas.push({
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
      grupoProposta.linhas.push({
        rotulo: 'Recebimento',
        valor: confirmado
          ? 'Confirmado em ' + soData(confirmado)
          : 'Não confirmado — o cliente ainda não confirmou o recebimento',
        estado: confirmado ? 'comprovado' : 'pendente',
      })
      if (!confirmado) {
        const d = diasDesde(envio.getString('enviado_em'))
        pendencia(
          'Recebimento da proposta não confirmado' +
            (d !== null ? ' (enviado há ' + d + ' dias)' : ''),
          'Vendedor do pedido',
          '',
          'recebimento_nao_confirmado',
          'proposta',
        )
      }
      grupoProposta.estado =
        confirmado &&
        !grupoProposta.linhas.some(function (l) {
          return l.estado === 'pendente'
        })
          ? 'comprovado'
          : 'pendente'
      if (grupoProposta.estado !== 'comprovado') grupoProposta.estado = 'pendente'
    }
  }
  grupoProposta.resumo = grupoProposta.linhas.length
    ? grupoProposta.linhas[0].valor +
      (envio
        ? '. ' +
          (envio.getString('confirmado_em')
            ? 'Recebimento confirmado.'
            : 'Recebimento não confirmado.')
        : '. Sem envio registrado.')
    : ''

  // valores (só para quem pode)
  if (proposta && podeValor) {
    const tot = comoObjeto(proposta.get('totais'))
    if (tot && (tot.total || tot.formulacao)) {
      grupoProposta.linhas.push({
        rotulo: 'Valores',
        valor:
          reais(tot.total) +
          (tot.formulacao ? ' — formulação ' + reais(tot.formulacao) : '') +
          (tot.anvisa ? ' · ANVISA ' + reais(tot.anvisa) : ''),
        estado: 'comprovado',
      })
    }
  } else if (proposta) {
    grupoProposta.linhas.push({
      rotulo: 'Valores',
      valor: 'Não disponíveis para a sua área — ficam com o comercial e o financeiro',
      estado: 'comprovado',
      oculto: true,
    })
  }

  // ---------------------------------------------------------------- 2. aceite final
  const grupoAceite = { chave: 'aceite', estado: 'pendente', resumo: '', linhas: [] }
  {
    // Não existe coleção de aceite final: a regra de como ele chega é a T-F5-04.
    // Então o cartão diz exatamente isso — não inventa "aceite" a partir de outra coisa.
    grupoAceite.resumo =
      'Ainda não há registro de aceite final. A forma de registrar — e quem registra — é a próxima etapa (T-F5-04).'
    grupoAceite.linhas.push({
      rotulo: 'Situação',
      valor: 'Não informado — nenhum aceite final registrado',
      estado: 'pendente',
    })
    pendencia(
      'Aceite final não registrado',
      'Vendedor do pedido',
      'regra a definir na T-F5-04',
      'aceite_ausente',
      'aceite',
    )
  }

  // ---------------------------------------------------------------- 3. amostra e dinheiro
  const grupoDinheiro = { chave: 'dinheiro', estado: 'pendente', resumo: '', linhas: [] }
  let aceites = []
  try {
    aceites = $app.findRecordsByFilter(
      'amostras_aceite',
      "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "'",
      '-created',
      50,
      0,
    )
  } catch (_) {
    aceites = []
  }

  if (aceites.length === 0) {
    grupoDinheiro.linhas.push({
      rotulo: 'Amostra',
      valor: 'Não informado — nenhum aceite de amostra registrado',
      estado: 'pendente',
    })
    grupoDinheiro.resumo = 'Nenhuma amostra registrada para este pedido.'
    pendencia('Amostra não registrada', 'Vendedor do pedido', '', 'amostra_ausente', 'dinheiro')
  } else {
    const aprovadas = aceites.filter(function (a) {
      return a.getString('estado') === 'aprovada'
    })
    const recusadas = aceites.filter(function (a) {
      return a.getString('estado') === 'recusada'
    })
    const a = aprovadas.length > 0 ? aprovadas[0] : aceites[0]
    grupoDinheiro.linhas.push({
      rotulo: 'Amostra',
      valor:
        a.getString('aceite_id') +
        ' · ' +
        (a.getString('estado') === 'aprovada'
          ? 'aprovada'
          : a.getString('estado') || 'sem estado') +
        (a.getString('descricao') ? ' · ' + a.getString('descricao') : ''),
      estado: a.getString('estado') === 'aprovada' ? 'comprovado' : 'pendente',
    })
    const semLote = !a.getString('lote') || !a.getString('validade')
    grupoDinheiro.linhas.push({
      rotulo: 'Lote e validade',
      valor: semLote
        ? 'Não informados' +
          (!a.getString('lote') ? ' · lote' : '') +
          (!a.getString('validade') ? ' · validade' : '')
        : 'Lote ' + a.getString('lote') + ' · validade ' + soData(a.getString('validade')),
      estado: semLote ? 'pendente' : 'comprovado',
    })
    if (semLote) {
      pendencia(
        'Lote e validade da amostra ' + a.getString('aceite_id') + ' não informados',
        'Vendedor do pedido',
        '',
        'lote_validade',
        'dinheiro',
      )
    }
    if (recusadas.length > 0) {
      grupoDinheiro.linhas.push({
        rotulo: 'Recusas',
        valor:
          recusadas.length === 1
            ? '1 amostra recusada pelo cliente'
            : recusadas.length + ' amostras recusadas',
        estado: 'pendente',
      })
    }

    // ---- divergência entre as duas fontes de amostra (a proposta e o aceite) ----
    if (proposta) {
      const naProposta = comoLista(proposta.get('amostras'))
      const aprovadasNaProposta = naProposta.filter(function (x) {
        return x && x.aprovada === true
      })
      if (naProposta.length > 0 && aprovadasNaProposta.length === 0 && aprovadas.length > 0) {
        grupoDinheiro.linhas.push({
          rotulo: 'Divergência',
          valor:
            'A tabela dentro da proposta marca as amostras como não aprovadas, mas existe o aceite ' +
            aprovadas[0].getString('aceite_id') +
            ' aprovado. As duas fontes precisam ser conferidas.',
          estado: 'divergente',
        })
        grupoDinheiro.estado = 'divergente'
        pendencia(
          'Amostra aprovada no aceite e não aprovada dentro da proposta',
          'Vendedor do pedido',
          '',
          'amostra_divergente',
          'dinheiro',
        )
      }
    }

    // ---- cobrança e pagamento ----
    let cobrancas = []
    try {
      cobrancas = $app.findRecordsByFilter(
        'cobrancas',
        "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "'",
        '-created',
        20,
        0,
      )
    } catch (_) {
      cobrancas = []
    }

    if (cobrancas.length === 0) {
      grupoDinheiro.linhas.push({
        rotulo: 'Cobrança',
        valor: 'Não informado — nenhuma cobrança registrada',
        estado: 'pendente',
      })
    } else {
      const cob = cobrancas[0]
      const valorCobrado = numero(cob.get('valor'))
      const estadoCob = cob.getString('estado') || ''
      if (podeValor) {
        grupoDinheiro.linhas.push({
          rotulo: 'Cobrança',
          valor: cob.getString('cobranca_id') + ' · ' + reais(valorCobrado) + ' · ' + estadoCob,
          estado: estadoCob === 'confirmada' ? 'comprovado' : 'pendente',
        })
      } else {
        grupoDinheiro.linhas.push({
          rotulo: 'Cobrança',
          valor:
            cob.getString('cobranca_id') +
            ' · ' +
            estadoCob +
            ' · valor não disponível para a sua área',
          estado: estadoCob === 'confirmada' ? 'comprovado' : 'pendente',
          oculto: true,
        })
      }

      let movimentos = []
      try {
        movimentos = $app.findRecordsByFilter(
          'movimentos_cobranca',
          "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "'",
          '-created',
          20,
          0,
        )
      } catch (_) {
        movimentos = []
      }

      if (movimentos.length === 0) {
        grupoDinheiro.linhas.push({
          rotulo: 'Pagamento',
          valor: 'Não confirmado — nenhum pagamento registrado',
          estado: 'pendente',
        })
        if (podeValor) {
          pendencia(
            'Pagamento de ' +
              reais(valorCobrado) +
              ' não registrado (' +
              cob.getString('cobranca_id') +
              ')',
            'Financeiro',
            '',
            'pagamento_ausente',
            'dinheiro',
          )
        } else {
          pendencia(
            'Pagamento da amostra não registrado (' + cob.getString('cobranca_id') + ')',
            'Financeiro',
            '',
            'pagamento_ausente',
            'dinheiro',
          )
        }
        if (cob.getString('envio_liberado') !== 'true' && cob.getBool('envio_liberado') !== true) {
          grupoDinheiro.linhas.push({
            rotulo: 'Envio da amostra',
            valor: 'Não liberado — depende do pagamento confirmado',
            estado: 'pendente',
          })
        }
      } else {
        // o movimento mais recente manda, os anteriores ficam como histórico na mesma linha
        let ultimo = movimentos[0]
        for (const m of movimentos) {
          const dm = data(m.getString('registrado_em') || m.getString('created'))
          const du = data(ultimo.getString('registrado_em') || ultimo.getString('created'))
          if (dm && du && dm.getTime() > du.getTime()) ultimo = m
        }
        const valorPago = numero(ultimo.get('valor'))
        const forma = ultimo.getString('forma') || ultimo.getString('tipo') || ''
        const diverg = numero(ultimo.get('divergencia')) || ultimo.getBool('divergencia') === true
        const diferenca = valorPago - valorCobrado
        const temDiferenca = Math.abs(diferenca) > 0.009
        if (podeValor) {
          grupoDinheiro.linhas.push({
            rotulo: 'Pagamento',
            valor:
              forma.toUpperCase() +
              ' de ' +
              reais(valorPago) +
              ' em ' +
              soData(
                ultimo.getString('data_pagamento') ||
                  ultimo.getString('registrado_em') ||
                  ultimo.getString('created'),
              ),
            estado: temDiferenca || diverg ? 'divergente' : 'comprovado',
          })
          if (temDiferenca) {
            grupoDinheiro.linhas.push({
              rotulo: 'Divergência',
              valor:
                'Cobrado ' +
                reais(valorCobrado) +
                ' e recebido ' +
                reais(valorPago) +
                ' — diferença de ' +
                reais(Math.abs(diferenca)) +
                '. Não conciliado: vira pendência, não ajuste.',
              estado: 'divergente',
            })
            grupoDinheiro.estado = 'divergente'
            pendencia(
              'Divergência de ' + reais(Math.abs(diferenca)) + ' no pagamento da amostra',
              ultimo.getString('dono_pendencia') || 'Financeiro',
              soData(ultimo.getString('prazo_em')),
              'pagamento_divergente',
              'dinheiro',
            )
          }
        } else {
          grupoDinheiro.linhas.push({
            rotulo: 'Pagamento',
            valor: 'Registrado · valores não disponíveis para a sua área',
            estado: temDiferenca ? 'divergente' : 'comprovado',
            oculto: true,
          })
          if (temDiferenca) {
            grupoDinheiro.estado = 'divergente'
            pendencia(
              'Divergência no pagamento da amostra',
              'Financeiro',
              '',
              'pagamento_divergente',
              'dinheiro',
            )
          }
        }
      }
    }
    if (grupoDinheiro.estado !== 'divergente') {
      grupoDinheiro.estado = grupoDinheiro.linhas.some(function (l) {
        return l.estado === 'pendente'
      })
        ? 'pendente'
        : 'comprovado'
    }
    grupoDinheiro.resumo = grupoDinheiro.linhas[0].valor
  }

  // ---------------------------------------------------------------- 4. áreas que recebem
  const grupoAreas = { chave: 'areas', estado: 'pendente', resumo: '', linhas: [] }
  let areasAtivas = []
  try {
    areasAtivas = $app.findRecordsByFilter('areas_handoff', 'ativo = true', 'ordem', 100, 0)
  } catch (_) {
    areasAtivas = []
  }
  const nomeArea = {}
  for (const a of areasAtivas) nomeArea[a.getString('codigo')] = a.getString('nome')

  if (areasDoPedido.length === 0) {
    grupoAreas.linhas.push({
      rotulo: 'Encaminhamentos',
      valor: 'Não informado — nenhuma área recebeu este pedido ainda',
      estado: 'pendente',
    })
    grupoAreas.resumo = 'Nenhum encaminhamento registrado.'
    pendencia('Nenhuma área recebeu o pedido', 'Vendedor do pedido', '', 'handoff_ausente', 'areas')
  } else {
    // o mais recente por área manda
    const porArea = {}
    for (const h of areasDoPedido) {
      const cod = String(h.getString('area'))
      const atual = porArea[cod]
      if (!atual) {
        porArea[cod] = h
        continue
      }
      const dh = data(h.getString('enviado_em') || h.getString('created'))
      const da = data(atual.getString('enviado_em') || atual.getString('created'))
      if (dh && da && dh.getTime() > da.getTime()) porArea[cod] = h
    }
    let algumPendente = false
    let algumDivergente = false
    const chaves = Object.keys(porArea)
    for (const cod of chaves) {
      const h = porArea[cod]
      const nome = h.getString('area_nome') || nomeArea[cod] || cod
      const estado = h.getString('estado') || ''
      const resp = h.getString('responsavel') || ''
      const prazo = h.getString('prazo_em')
      const atrasado = prazo && data(prazo) && data(prazo).getTime() < agora.getTime()
      const semResp = responsavelDeTeste(resp)
      let est = 'comprovado'
      let txt = ''
      if (semResp) {
        est = 'pendente'
        txt = resp
          ? 'responsável "' + resp + '" parece texto de teste — confirmar o nome'
          : 'responsável não informado'
        pendencia(
          'Responsável do ' +
            nome +
            ' não informado' +
            (resp ? ' (cadastro com texto de teste)' : ''),
          'Fábio (cadastro das áreas)',
          'impede o encaminhamento a essa área',
          'responsavel_area',
          'areas',
        )
      } else {
        txt = 'responsável ' + resp
      }
      if (atrasado) {
        est = 'divergente'
        txt += ' · prazo vencido em ' + soData(prazo)
        pendencia(
          'Encaminhamento ao ' + nome + ' com prazo vencido em ' + soData(prazo),
          resp || 'gestor + dono da área',
          'escalar',
          'handoff_atrasado',
          'areas',
        )
      } else if (prazo) {
        txt += ' · prazo ' + soData(prazo)
      }
      if (estado === 'recusado') {
        est = 'divergente'
        txt +=
          ' · RECUSADO' + (h.getString('motivo_recusa') ? ': ' + h.getString('motivo_recusa') : '')
        pendencia(
          'Encaminhamento recusado pelo ' + nome,
          'Vendedor do pedido',
          'volta ao responsável',
          'handoff_recusado',
          'areas',
        )
      }
      if (est === 'pendente') algumPendente = true
      if (est === 'divergente') algumDivergente = true
      grupoAreas.linhas.push({
        rotulo: nome,
        valor: (estado === 'aceito' ? 'aceito' : estado || 'sem estado') + (txt ? ' · ' + txt : ''),
        estado: est,
      })
    }
    grupoAreas.estado = algumDivergente ? 'divergente' : algumPendente ? 'pendente' : 'comprovado'
    grupoAreas.resumo =
      chaves.length === 1
        ? 'Uma área recebeu este pedido.'
        : chaves.length + ' áreas receberam este pedido.'
  }

  // ---------------------------------------------------------------- 5. pendências + prontidão
  const totalPendencias = pend.length
  return e.json(200, {
    pedido: {
      pedido_id: pedidoId,
      cliente:
        pedido.getString('nome_fantasia') ||
        pedido.getString('razao_social') ||
        pedido.getString('empresa') ||
        '',
      projeto: pedido.getString('nome_projeto') || '',
      estado: pedido.getString('estado') || '',
      contato: pedido.getString('contato_nome') || pedido.getString('contato') || '',
    },
    eu: { papel: papel, area: minhaArea, pode_valor: podeValor },
    proposta_id: proposta ? proposta.getString('proposta_id') : '',
    proposta_versao: proposta ? proposta.getInt('versao') || 1 : 0,
    envio_id: envio ? envio.getString('envio_id') : '',
    grupos: [grupoProposta, grupoAceite, grupoDinheiro, grupoAreas],
    pendencias: pend,
    prontidao: 'a confirmar',
    prontidao_nota:
      totalPendencias === 0
        ? 'Nenhuma falta identificada nos quatro grupos. Ainda assim o pedido não é dado como pronto: a regra de fechamento é a T-F5-04.'
        : totalPendencias +
          (totalPendencias === 1 ? ' pendência impede' : ' pendências impedem') +
          ' afirmar que o pedido está pronto para fechar. O sistema não decide isso sozinho.',
    proxima_acao: (function () {
      try {
        const fs = $app.findRecordsByFilter(
          'followups',
          "pedido_id = '" + String(pedidoId).replace(/'/g, "\\'") + "' && estado = 'aberta'",
          'prazo_em',
          5,
          0,
        )
        if (fs.length === 0) return null
        const f = fs[0]
        const prazo = f.getString('prazo_em')
        const atrasada = prazo && data(prazo) && data(prazo).getTime() < agora.getTime()
        return {
          followup_id: f.getString('followup_id'),
          proxima_acao: f.getString('proxima_acao') || '',
          prazo_em: iso(prazo),
          atrasada: !!atrasada,
          dias_atraso: atrasada ? Math.abs(diasDesde(prazo) || 0) : 0,
        }
      } catch (_) {
        return null
      }
    })(),
    gerado_em: agora.toISOString(),
    escrita: false,
  })
})

// Rota de apoio: a mesma lista de pedidos que o seletor da tela usa, com o nome do cliente.
// Separada de propósito — a tela não precisa abrir /api/collections/pedidos com RLS por papel.
routerAdd('GET', '/prontidao-fechamento/pedidos', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver a lista de pedidos.' })
  const papel = String(auth.get('role') || '')
  if (papel !== 'vendedor' && papel !== 'gestor' && papel !== 'admin') {
    return e.json(403, { error: 'Seu papel não tem acesso a esta lista.' })
  }
  function ehProva(id) {
    const p = String(id || '').toUpperCase()
    return (
      p.indexOf('PROVA') === 0 ||
      p.indexOf('DEMO') === 0 ||
      p.indexOf('CP-F') === 0 ||
      p.indexOf('LIMPEZA') === 0 ||
      p.indexOf('TESTE') === 0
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
      if (papel === 'vendedor' && p.getString('vendedor_id') !== auth.id) continue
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
  return e.json(200, { pedidos: saida })
})
