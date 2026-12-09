// pocketbase/hooks/calculo_investimento.js
// T-F2-005 — Cálculo de investimento, componentes e comparação com política
// (SPEC-2-003, onda 5; CA-2-013/014/017).
// RN-2.011: total por linha e por projeto com componentes SEPARADOS e
//           incluído/excluído/pendente EXPLÍCITOS — componente sem regra cadastrada
//           fica pendente, NUNCA estimado (nada é inferido).
// RN-2.012/2.014: política cadastrada → comparação exibindo a regra usada;
//           política ausente OU componente vencido → revisao_de_preco, versão
//           anterior preservada, sem número publicado.
// Insumos do champion (19/10): componentes = formulação (custo da Cotação) + Anvisa +
// serviços adicionais por unidade (componentes_investimento: lacre 0,60 ·
// montagem_caixa 2,50 · rotulagem 0,60 · celofane 1,00 — semente 0023).
// Fontes dos valores: o catálogo tem preco_kg (R$/kg) e lote_minimo; Anvisa e a
// mão-de-obra (colunas E/G/H da tabela jan-2025) NÃO estão no catálogo — são
// parâmetros da Cotação (tabela-custos.json). O hook NUNCA estima: Anvisa e MO
// chegam no item do pedido (informadas pela Cotação com a fórmula travada); sem
// valor → pendência nomeada, linha fora do total (comportamento da SPEC).
// Entrada: pedido (produtos JSON: produto_id da Cotação/E2, tamanho, quantidade,
// mao_de_obra/un, anvisa/un, servicos "id1,id2") + catálogo + componentes + política.
// ATENÇÃO JSVM: TODA a lógica INLINE nos callbacks — declarações top-level NÃO são
// visíveis dentro dos callbacks (QA v0.0.122 pegou).

// ---------- CREATE: calcula o investimento do pedido no servidor ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'investimento') return e.next()
  const auth = e.auth
  const r = e.record
  const motivo = e.requestInfo().body?.motivo || ''

  // carimbo de posse/RLS (padrão composicao)
  if (!r.getString('vendedor_id') && auth) r.set('vendedor_id', auth.id)
  if (!r.getString('responsavel_id') && auth) r.set('responsavel_id', auth.id)
  if (!r.getString('responsavel_nome') && auth)
    r.set('responsavel_nome', auth.get('name') || auth.get('email') || '')

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function registrarEvento(acao, campo, antes, depois, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', auth ? auth.get('role') || '' : '')
      // T-F2-007 (CA-2-019): evento NOMEADO por superfície — auditor distingue de onde veio
      ev.set(
        'acao',
        acao === 'criar'
          ? 'calcular_investimento'
          : acao === 'editar'
            ? 'recalcular_investimento'
            : acao,
      )
      ev.set('pedido_id_ref', r.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivo || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('investimento: falha ao registrar evento', err)
    }
  }

  // pedido (produtos JSON)
  let pedidoRec = null
  try {
    const found = $app.findRecordsByFilter(
      'pedidos',
      "pedido_id = '" + r.getString('pedido_id') + "'",
      '-versao,-created',
      1,
      0,
    )
    if (found.length > 0) pedidoRec = found[0]
  } catch (err) {
    console.error('investimento: falha ao ler pedido', err)
  }
  let itens = []
  try {
    const bruto = pedidoRec
      ? pedidoRec.getString('produtos') || '[]'
      : r.getString('produtos') || '[]'
    itens = JSON.parse(bruto)
  } catch (err) {
    console.error('investimento: produtos JSON inválido', err)
  }

  // componentes vigentes (ativos, vigência ok)
  const componentes = {}
  const pendComp = []
  try {
    const recs = $app.findRecordsByFilter('componentes_investimento', 'ativo = true', '', 100, 0)
    for (const c of recs) {
      const vig = c.getString('vigencia_fim')
      const vencido = vig ? new Date(vig).getTime() < Date.now() : false
      if (vencido) {
        pendComp.push('fonte_divergente:componente_vencido:' + c.getString('componente_id'))
        continue
      }
      componentes[c.getString('componente_id')] = {
        nome: c.getString('nome'),
        regra: c.getString('regra'),
        valor: c.getFloat('valor'),
        fonte: c.getString('fonte'),
      }
    }
  } catch (err) {
    console.error('investimento: falha ao ler componentes', err)
  }

  // política vigente (I6: ainda não cadastrada → revisao_de_preco)
  let politica = null
  try {
    const found = $app.findRecordsByFilter('politica_investimento', 'ativo = true', '-versao', 1, 0)
    if (found.length > 0) politica = found[0]
  } catch (err) {
    // coleção ainda não existe — política ausente (comportamento da SPEC)
  }

  const totalLinhas = []
  const compProjeto = {
    formulacao: 0,
    anvisa: 0,
    lacre: 0,
    montagem_caixa: 0,
    rotulagem: 0,
    celofane: 0,
  }
  const pendentesGlobais = []
  let totalProjeto = 0
  let fomulaGeral = ''
  // T-F5-07 (09/12/2026) — A ANVISA É UMA VEZ POR PRODUTO, NÃO POR LINHA.
  //
  // O DEFEITO, medido: duas linhas do MESMO produto, R$ 450 de ANVISA em cada, e o
  // projeto somou R$ 900. A regra do champion (20/10/2026) é explícita — "ANVISA = UMA
  // VEZ POR PRODUTO, nunca por quantidade" — e a Cotação no navegador já faz assim. O
  // hook somava por LINHA (`compProjeto.anvisa += anvisaTotal` dentro do laço), então o
  // valor era cobrado de novo a cada linha do mesmo produto.
  //
  // COMO FICA: o valor de cada produto entra uma única vez, na PRIMEIRA linha dele. As
  // demais linhas do mesmo produto mostram `anvisa: 0` e dizem por quê, para a conta
  // continuar conferível linha por linha. Produto diferente é produto diferente: paga.
  const anvisaJaCobrada = {}
  for (const it of itens) {
    const pid = String(it.produto_id || '')
    const tamanho = parseFloat(String(it.tamanho || '').replace(',', '.')) || 0
    const qtd = parseInt(String(it.quantidade || '').replace(/\D/g, ''), 10) || 0
    const nome = String(it.produto || '')
    const moUn = parseFloat(String(it.mao_de_obra || '').replace(',', '.')) || 0
    const anvisaUn = parseFloat(String(it.anvisa || '').replace(',', '.')) || 0

    let prod = null
    if (pid) {
      try {
        const found = $app.findRecordsByFilter(
          'produtos',
          "produto_id = '" + pid + "'",
          '-versao',
          1,
          0,
        )
        if (found.length > 0 && found[0].getString('status') === 'aprovado') prod = found[0]
      } catch (err) {
        console.error('investimento: falha ao ler produto', pid, err)
      }
    }

    // linha sem dado → pendências nomeadas, fora do total, nunca trava as demais
    if (!prod || !tamanho || !qtd) {
      const pendLinha = []
      if (!prod) pendLinha.push('produto_nao_vinculado:' + (pid || nome))
      if (!tamanho) pendLinha.push('dado_ausente:tamanho')
      if (!qtd) pendLinha.push('dado_ausente:quantidade')
      totalLinhas.push({
        item_id: it.id || '',
        produto: nome,
        total: null,
        componentes: null,
        pendencias: pendLinha,
      })
      for (const p of pendLinha) pendentesGlobais.push('linha:' + nome + ':' + p)
      continue
    }

    // formulação = custo da Cotação (fórmula travada): (valor_kg ÷ 1000) × tamanho + MO/un
    const valorKg = prod.getFloat('preco_kg')
    const custoUnitario = (valorKg / 1000) * tamanho + moUn
    const totalProducao = custoUnitario * qtd
    // ANVISA = UMA VEZ POR PRODUTO (champion 20/10/2026): o valor informado pela
    // Cotação é POR PRODUTO (R$ 450,00 na tabela jan-2025) — entra UMA única vez
    // na linha, NUNCA multiplicado pela quantidade (igual ao subtotal da Cotação:
    // produção + anvisa). Serviços adicionais SIM são por unidade.
    // T-F5-07: a ANVISA entra UMA vez POR PRODUTO — a chave é o produto (ou o nome, quando
    // a linha não trouxe id). A 2ª linha do mesmo produto recebe 0 e diz por quê.
    const chaveAnvisa = pid || 'nome:' + nome
    let anvisaTotal = 0
    if (anvisaUn > 0 && !anvisaJaCobrada[chaveAnvisa]) {
      anvisaTotal = anvisaUn
      anvisaJaCobrada[chaveAnvisa] = true
    }

    // serviços adicionais por unidade (componentes cadastrados; nunca estimados)
    const servicos = String(it.servicos || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const servicosDetalhe = []
    let servicosUn = 0
    for (const sid of servicos) {
      const c = componentes[sid]
      if (c && c.regra === 'por_unidade' && c.valor > 0) {
        servicosUn += c.valor
        servicosDetalhe.push({
          id: sid,
          nome: c.nome,
          valor_un: c.valor,
          fonte: c.fonte,
          estado: 'incluido',
        })
      } else if (c) {
        servicosDetalhe.push({
          id: sid,
          nome: c.nome,
          valor_un: null,
          fonte: c.fonte,
          estado: 'pendente',
        })
        pendentesGlobais.push('componente_sem_regra:' + sid)
      } else {
        servicosDetalhe.push({ id: sid, nome: sid, valor_un: null, fonte: '', estado: 'pendente' })
        pendentesGlobais.push('componente_nao_cadastrado:' + sid)
      }
    }

    const totalLinha = totalProducao + anvisaTotal + servicosUn * qtd

    totalLinhas.push({
      item_id: it.id || '',
      produto: nome,
      total: arred(totalLinha),
      componentes: {
        formulacao: arred(totalProducao),
        anvisa: arred(anvisaTotal),
        servicos: servicosDetalhe,
        servicos_total: arred(servicosUn * qtd),
      },
      pendencias: [],
    })

    compProjeto.formulacao += totalProducao
    compProjeto.anvisa += anvisaTotal
    for (const s of servicosDetalhe) {
      if (s.estado === 'incluido' && s.valor_un !== null) {
        const chave = s.id
        if (chave in compProjeto) compProjeto[chave] += s.valor_un * qtd
      }
    }
    totalProjeto += totalLinha
    fomulaGeral +=
      (fomulaGeral ? ' · ' : '') +
      nome +
      ': formulação (valor_kg÷1000)×' +
      tamanho +
      '+' +
      moUn +
      ' = ' +
      arred(custoUnitario) +
      '/un × ' +
      qtd +
      ' + Anvisa ' +
      arred(anvisaTotal) +
      ' + serviços ' +
      arred(servicosUn * qtd) +
      ' = ' +
      arred(totalLinha)
  }

  // ---------- comparação com a política (RN-2.012/2.014) ----------
  let estado = 'calculado'
  const pend = pendentesGlobais.slice()
  let comparacao = ''
  if (!politica) {
    estado = 'revisao_de_preco'
    pend.push('politica_ausente')
    comparacao =
      'Política de investimento não cadastrada — comparação indisponível (revisao_de_preco). O total foi calculado, mas não é publicado como comparação até a política ser cadastrada pelo responsável (I7: Fábio/admin).'
  } else {
    let limiares = []
    try {
      limiares = politica.get('limiares') || []
    } catch (err) {
      limiares = []
    }
    let regra = ''
    for (const l of limiares) {
      const ate = l.ate === undefined || l.ate === null ? Infinity : Number(l.ate)
      if (totalProjeto <= ate) {
        regra = l.descricao || ''
        break
      }
    }
    comparacao = regra
      ? 'Total ' + arred(totalProjeto) + ' → regra: ' + regra
      : 'Total ' + arred(totalProjeto) + ' → sem faixa correspondente na política'
    if (!regra) pend.push('politica_sem_faixa')
  }

  // componente vencido → revisao_de_preco (fonte divergente, RN-2.014)
  if (pendComp.length > 0) {
    estado = 'revisao_de_preco'
    for (const p of pendComp) pend.push(p)
  }

  r.set('total_linhas', JSON.stringify(totalLinhas))
  r.set('total_projeto', arred(totalProjeto))
  r.set(
    'componentes_projeto',
    JSON.stringify(Object.assign({}, compProjeto, { pendentes: pendentesGlobais })),
  )
  r.set('componentes_resumo', fomulaGeral)
  r.set('estado', estado)
  r.set('pendencias', JSON.stringify(pend))
  r.set('comparacao', comparacao)
  r.set('fomula_usada', fomulaGeral)
  r.set(
    'fonte',
    'Cotação (fórmula travada) + catálogo aprovado + componentes_investimento vigentes',
  )
  r.set('versao', 1)

  const res = e.next()
  registrarEvento('criar', '', '', estado, 'permitido')
  return res
}, 'investimento')

// ---------- UPDATE: recalcula do zero (idempotente) ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'investimento') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const motivo = e.requestInfo().body?.motivo || ''
  // T-F2-008 (CA-2-022): rollback restaura o estado GRAVADO — o motor NÃO recalcula
  // por cima (o recálculo idempotente devolveria revisao_de_preco e desfaria o rollback)
  if ((e.requestInfo().body || {}).acao === 'rollback') return e.next()

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function registrarEvento(acao, campo, antes, depois, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', auth ? auth.get('role') || '' : '')
      ev.set('acao', acao)
      ev.set('pedido_id_ref', r.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivo || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('investimento: falha ao registrar evento', err)
    }
  }

  let pedidoRec = null
  try {
    const found = $app.findRecordsByFilter(
      'pedidos',
      "pedido_id = '" + r.getString('pedido_id') + "'",
      '-versao,-created',
      1,
      0,
    )
    if (found.length > 0) pedidoRec = found[0]
  } catch (err) {
    console.error('investimento: falha ao ler pedido', err)
  }
  let itens = []
  try {
    const bruto = pedidoRec
      ? pedidoRec.getString('produtos') || '[]'
      : r.getString('produtos') || '[]'
    itens = JSON.parse(bruto)
  } catch (err) {
    console.error('investimento: produtos JSON inválido', err)
  }

  const componentes = {}
  const pendComp = []
  try {
    const recs = $app.findRecordsByFilter('componentes_investimento', 'ativo = true', '', 100, 0)
    for (const c of recs) {
      const vig = c.getString('vigencia_fim')
      const vencido = vig ? new Date(vig).getTime() < Date.now() : false
      if (vencido) {
        pendComp.push('fonte_divergente:componente_vencido:' + c.getString('componente_id'))
        continue
      }
      componentes[c.getString('componente_id')] = {
        nome: c.getString('nome'),
        regra: c.getString('regra'),
        valor: c.getFloat('valor'),
        fonte: c.getString('fonte'),
      }
    }
  } catch (err) {
    console.error('investimento: falha ao ler componentes', err)
  }

  let politica = null
  try {
    const found = $app.findRecordsByFilter('politica_investimento', 'ativo = true', '-versao', 1, 0)
    if (found.length > 0) politica = found[0]
  } catch (err) {
    void err
  }

  const totalLinhas = []
  const compProjeto = {
    formulacao: 0,
    anvisa: 0,
    lacre: 0,
    montagem_caixa: 0,
    rotulagem: 0,
    celofane: 0,
  }
  const pendentesGlobais = []
  let totalProjeto = 0
  let fomulaGeral = ''
  // T-F5-07: ANVISA uma vez POR PRODUTO também no recálculo (mesma regra do CREATE).
  const anvisaJaCobrada = {}

  for (const it of itens) {
    const pid = String(it.produto_id || '')
    const tamanho = parseFloat(String(it.tamanho || '').replace(',', '.')) || 0
    const qtd = parseInt(String(it.quantidade || '').replace(/\D/g, ''), 10) || 0
    const nome = String(it.produto || '')
    const moUn = parseFloat(String(it.mao_de_obra || '').replace(',', '.')) || 0
    const anvisaUn = parseFloat(String(it.anvisa || '').replace(',', '.')) || 0

    let prod = null
    if (pid) {
      try {
        const found = $app.findRecordsByFilter(
          'produtos',
          "produto_id = '" + pid + "'",
          '-versao',
          1,
          0,
        )
        if (found.length > 0 && found[0].getString('status') === 'aprovado') prod = found[0]
      } catch (err) {
        console.error('investimento: falha ao ler produto', pid, err)
      }
    }

    if (!prod || !tamanho || !qtd) {
      const pendLinha = []
      if (!prod) pendLinha.push('produto_nao_vinculado:' + (pid || nome))
      if (!tamanho) pendLinha.push('dado_ausente:tamanho')
      if (!qtd) pendLinha.push('dado_ausente:quantidade')
      totalLinhas.push({
        item_id: it.id || '',
        produto: nome,
        total: null,
        componentes: null,
        pendencias: pendLinha,
      })
      for (const p of pendLinha)
        pendLinha.length && pendentesGlobais.push('linha:' + nome + ':' + p)
      continue
    }

    const valorKg = prod.getFloat('preco_kg')
    const custoUnitario = (valorKg / 1000) * tamanho + moUn
    const totalProducao = custoUnitario * qtd
    // ANVISA = UMA VEZ POR PRODUTO (champion 20/10/2026) — mesmo fix do CREATE
    let anvisaTotal = 0
    if (anvisaUn > 0 && !anvisaJaCobrada[pid || 'nome:' + nome]) {
      anvisaTotal = anvisaUn
      anvisaJaCobrada[pid || 'nome:' + nome] = true
    }

    const servicos = String(it.servicos || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const servicosDetalhe = []
    let servicosUn = 0
    for (const sid of servicos) {
      const c = componentes[sid]
      if (c && c.regra === 'por_unidade' && c.valor > 0) {
        servicosUn += c.valor
        servicosDetalhe.push({
          id: sid,
          nome: c.nome,
          valor_un: c.valor,
          fonte: c.fonte,
          estado: 'incluido',
        })
      } else if (c) {
        servicosDetalhe.push({
          id: sid,
          nome: c.nome,
          valor_un: null,
          fonte: c.fonte,
          estado: 'pendente',
        })
        pendentesGlobais.push('componente_sem_regra:' + sid)
      } else {
        servicosDetalhe.push({ id: sid, nome: sid, valor_un: null, fonte: '', estado: 'pendente' })
        pendentesGlobais.push('componente_nao_cadastrado:' + sid)
      }
    }

    const totalLinha = totalProducao + anvisaTotal + servicosUn * qtd

    totalLinhas.push({
      item_id: it.id || '',
      produto: nome,
      total: arred(totalLinha),
      componentes: {
        formulacao: arred(totalProducao),
        anvisa: arred(anvisaTotal),
        servicos: servicosDetalhe,
        servicos_total: arred(servicosUn * qtd),
      },
      pendencias: [],
    })

    compProjeto.formulacao += totalProducao
    compProjeto.anvisa += anvisaTotal
    for (const s of servicosDetalhe) {
      if (s.estado === 'incluido' && s.valor_un !== null) {
        const chave = s.id
        if (chave in compProjeto) compProjeto[chave] += s.valor_un * qtd
      }
    }
    totalProjeto += totalLinha
    fomulaGeral +=
      (fomulaGeral ? ' · ' : '') +
      nome +
      ': formulação (valor_kg÷1000)×' +
      tamanho +
      '+' +
      moUn +
      ' = ' +
      arred(custoUnitario) +
      '/un × ' +
      qtd +
      ' + Anvisa ' +
      arred(anvisaTotal) +
      ' + serviços ' +
      arred(servicosUn * qtd) +
      ' = ' +
      arred(totalLinha)
  }

  let estado = 'calculado'
  const pend = pendentesGlobais.slice()
  let comparacao = ''
  if (!politica) {
    estado = 'revisao_de_preco'
    pend.push('politica_ausente')
    comparacao =
      'Política de investimento não cadastrada — comparação indisponível (revisao_de_preco). O total foi calculado, mas não é publicado como comparação até a política ser cadastrada pelo responsável (I7: Fábio/admin).'
  } else {
    let limiares = []
    try {
      limiares = politica.get('limiares') || []
    } catch (err) {
      limiares = []
    }
    let regra = ''
    for (const l of limiares) {
      const ate = l.ate === undefined || l.ate === null ? Infinity : Number(l.ate)
      if (totalProjeto <= ate) {
        regra = l.descricao || ''
        break
      }
    }
    comparacao = regra
      ? 'Total ' + arred(totalProjeto) + ' → regra: ' + regra
      : 'Total ' + arred(totalProjeto) + ' → sem faixa correspondente na política'
    if (!regra) pend.push('politica_sem_faixa')
  }

  if (pendComp.length > 0) {
    estado = 'revisao_de_preco'
    for (const p of pendComp) pend.push(p)
  }

  r.set('total_linhas', JSON.stringify(totalLinhas))
  r.set('total_projeto', arred(totalProjeto))
  r.set(
    'componentes_projeto',
    JSON.stringify(Object.assign({}, compProjeto, { pendentes: pendentesGlobais })),
  )
  r.set('componentes_resumo', fomulaGeral)
  r.set('estado', estado)
  r.set('pendencias', JSON.stringify(pend))
  r.set('comparacao', comparacao)
  r.set('fomula_usada', fomulaGeral)
  r.set(
    'fonte',
    'Cotação (fórmula travada) + catálogo aprovado + componentes_investimento vigentes',
  )
  r.set('versao', (original.getInt('versao') || 1) + 1)

  return e.next()
}, 'investimento')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'investimento') return e.next()
  const auth = e.auth
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', auth ? auth.get('role') || '' : '')
    ev.set('acao', 'negar')
    ev.set('pedido_id_ref', e.record.getString('pedido_id'))
    ev.set('campo', 'investimento')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('investimento: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Registros de investimento não podem ser excluídos (retenção) — recalcule com trilha (RN-2.005).',
  )
}, 'investimento')
