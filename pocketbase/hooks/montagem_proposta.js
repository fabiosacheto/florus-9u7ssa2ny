// pocketbase/hooks/montagem_proposta.js
// T-F3-003 — Montagem da proposta a partir do pedido, do catálogo e do conteúdo aprovado
// (SPEC-3-002, onda 3; CA-3-007/008/010).
//
// O que o servidor faz no CREATE (o cliente NÃO manda número nenhum — nunca confiar no cliente):
//   1. lê o pedido VIGENTE (produtos, cliente, contato) e o catálogo APROVADO (preco_kg);
//   2. lê os blocos de conteúdo APROVADOS e vigentes (na ordem aprovada) e resolve os
//      marcadores {{...}} com os dados do pedido e das condições de pagamento;
//   3. recalcula a tabela de produtos com a MESMA fórmula da Cotação/investimento
//      ((preco_kg/1000)*tamanho + mão de obra) × quantidade + ANVISA UMA VEZ por produto
//      + serviços adicionais por unidade;
//   4. compara com o investimento vigente da Fase 2 — divergência vira revisao_de_preco
//      NOMEADA e bloqueia o envio (RN-3.007), nunca divergência silenciosa;
//   5. congela tudo (snapshot) e numera a proposta (ANO-####).
//
// CONDIÇÕES DE PAGAMENTO — decisão do champion 29/10/2026:
//   padrão = 80% no aceite da proposta + 20% no término da produção, antes da saída das
//   mercadorias. O vendedor pode alterar, MAS a alteração só vale com aprovação de um
//   GESTOR e ninguém aprova a própria alteração. Sem aprovação, o envio fica bloqueado.
//
// RN-3.005/CA-3-008: nasce `rascunho` e NUNCA envia antes da revisão do vendedor. O envio
// com registro é a SPEC-3-004 (T-F3-006) — aqui a tentativa é negada com motivo auditado.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks — top-level não é visível (lição T-F1-007).
// `require('./local')` NÃO funciona neste runtime (skip_cloud_hooks_guide §15): o motor de
// montagem vive no CREATE deste mesmo arquivo e a nova versão (T-F3-004) replica os passos
// aqui dentro. Existe prova que monta uma proposta pelo CREATE e outra por `nova_versao` do
// MESMO pedido e compara linha a linha (scripts/tf3004-tdd.py, CP-F3-006) — se a fórmula
// divergir, o TDD acusa.

// =============================== CREATE ===============================
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'propostas') return e.next()
  const auth = e.auth
  const r = e.record
  const body = e.requestInfo().body || {}
  const motivo = body.motivo || ''
  const papel = auth ? auth.get('role') || '' : ''
  const agora = new Date()

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function brl(v) {
    return (
      'R$ ' +
      (Math.round(v * 100) / 100)
        .toFixed(2)
        .replace('.', ',')
        .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    )
  }
  function dataBR(iso) {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    const dia = String(d.getDate()).padStart(2, '0')
    const mes = String(d.getMonth() + 1).padStart(2, '0')
    return dia + '/' + mes + '/' + d.getFullYear()
  }
  function registrar(acao, campo, antes, depois, resultado, motivoEv) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acao)
      ev.set('pedido_id_ref', r.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('propostas: falha ao registrar evento', acao, err)
    }
  }

  // ---- posse / RLS ----
  if (!r.getString('vendedor_id') && auth) r.set('vendedor_id', auth.id)
  if (!r.getString('responsavel_id') && auth) r.set('responsavel_id', auth.id)
  if (!r.getString('responsavel_nome') && auth)
    r.set('responsavel_nome', auth.get('name') || auth.get('email') || '')

  const pedidoId = r.getString('pedido_id')
  if (!pedidoId) {
    throw new BadRequestError('Informe o pedido (pedido_id) de onde a proposta será montada.')
  }

  // ---- pedido vigente ----
  let pedido = null
  try {
    const found = $app.findRecordsByFilter(
      'pedidos',
      "pedido_id = '" + pedidoId + "'",
      '-versao,-created',
      1,
      0,
    )
    if (found.length > 0) pedido = found[0]
  } catch (err) {
    console.error('propostas: falha ao ler pedido', err)
  }
  if (!pedido) {
    throw new BadRequestError(
      'Pedido ' +
        pedidoId +
        ' não encontrado — a proposta é sempre montada a partir de um pedido existente.',
    )
  }
  if (pedido.getString('substituido_por')) {
    throw new BadRequestError(
      'O pedido ' +
        pedidoId +
        ' está substituído pelo pedido ' +
        pedido.getString('substituido_por') +
        ' — monte a proposta a partir da versão vigente (padrão Fase 1).',
    )
  }

  // ===================== T-F3-004 — VERSÃO E ROLLBACK (RN-3.006 / RN-3.008) =====================
  // As duas ações entram por AQUI, pelo CREATE, de propósito: o motor de montagem é UM só (o
  // deste arquivo) e `require('./local')` não existe neste runtime. Assim, "nova versão" é a
  // mesma conta de "montar proposta", sem uma segunda fórmula para divergir.
  //   body.versao_anterior = ANO-#### → NOVA VERSÃO: remonta do pedido + catálogo do MOMENTO
  //        (decisão do champion 02/11/2026), preservando amostras e condições da anterior;
  //   body.rollback_de     = ANO-#### → ROLLBACK: restaura o CONTEÚDO da última versão
  //        revisada (é o que foi aprovado — não se remonta o que já foi aprovado),
  //        com recibo auditado de quem, quando, de qual para qual e por quê.
  // Alçadas na matriz (fail-closed, RN-2.019 — semente na migration 0037):
  //   nova_versao_proposta = vendedor DONO da proposta + gestor/admin
  //   rollback_proposta    = gestor/admin (padrão T-F2-008)
  const versaoAnteriorNum = String(body.versao_anterior || '').trim()
  const rollbackNum = String(body.rollback_de || '').trim()
  const ehNovaVersao = !!versaoAnteriorNum
  const ehRollback = !!rollbackNum
  if (ehNovaVersao && ehRollback) {
    throw new BadRequestError(
      'Escolha uma ação: nova versão OU rollback — as duas no mesmo pedido de criação não fazem sentido.',
    )
  }

  function lerPropostaPorNumero(numero) {
    try {
      const achados = $app.findRecordsByFilter(
        'propostas',
        "proposta_id = '" + numero + "'",
        '-created',
        1,
        0,
      )
      return achados.length > 0 ? achados[0] : null
    } catch (err) {
      console.error('propostas: falha ao ler proposta ' + numero, err)
      return null
    }
  }
  /** Papel mínimo da ação na matriz. Vazio = ação sem linha → NEGAR (fail-closed). */
  function papelMinimoDaMatriz(acaoNome) {
    try {
      const rows = $app.findRecordsByFilter(
        'matriz_alcadas',
        "superficie = 'proposta' && acao = '" + acaoNome + "'",
        '',
        1,
        0,
      )
      return rows.length > 0 ? rows[0].getString('papel_minimo') : ''
    } catch (err) {
      console.error('propostas: falha ao ler matriz_alcadas', acaoNome, err)
      return ''
    }
  }
  const NIVEL_PAPEL = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelDoPapel = NIVEL_PAPEL[papel] !== undefined ? NIVEL_PAPEL[papel] : -1
  const donoAtual = auth ? auth.id : ''

  let anterior = null
  // Quem vira `substituida` quando a nova nasce. Normalmente é a própria `versao_anterior`;
  // no rollback é a versão ATUAL (a que está sendo trocada), não a de onde se copia.
  let substituirAoFinal = null
  let versaoNova = 1
  let origemLinhagem = ''
  let restauradaDe = ''
  let condicoesAnteriores = null
  let amostrasAnteriores = null
  let pendenciasAnteriores = []

  if (ehNovaVersao) {
    const minimo = papelMinimoDaMatriz('nova_versao_proposta')
    if (!minimo) {
      throw new BadRequestError(
        'Ação "nova_versao_proposta" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
      )
    }
    const nivelMinimo = NIVEL_PAPEL[minimo] !== undefined ? NIVEL_PAPEL[minimo] : 99
    if (nivelDoPapel < nivelMinimo) {
      throw new BadRequestError(
        'Seu papel (' + (papel || 'sem papel') + ') não cria nova versão — exige ' + minimo + '.',
      )
    }
    anterior = lerPropostaPorNumero(versaoAnteriorNum)
    if (!anterior) {
      throw new BadRequestError('Proposta ' + versaoAnteriorNum + ' não encontrada.')
    }
    // vendedor só mexe na PRÓPRIA proposta (o papel sozinho não basta — a decisão de 02/11
    // diz "vendedor dono"); gestor e admin atuam em todas.
    if (nivelDoPapel < NIVEL_PAPEL.gestor && anterior.getString('vendedor_id') !== donoAtual) {
      throw new BadRequestError(
        'Você só cria nova versão das suas próprias propostas — a proposta ' +
          versaoAnteriorNum +
          ' é de outro vendedor.',
      )
    }
    if (anterior.getString('substituido_por')) {
      throw new BadRequestError(
        'A proposta ' +
          versaoAnteriorNum +
          ' já foi substituída por ' +
          anterior.getString('substituido_por') +
          ' — a versão nova parte sempre da versão vigente.',
      )
    }
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Criar nova versão exige motivo (mín. 10 caracteres) — ele fica na trilha e na auditoria.',
      )
    }
    if (anterior.getString('pedido_id') !== pedidoId) {
      throw new BadRequestError(
        'A nova versão é do mesmo pedido da proposta ' +
          versaoAnteriorNum +
          ' (pedido ' +
          anterior.getString('pedido_id') +
          ').',
      )
    }
    versaoNova = (anterior.getInt('versao') || 1) + 1
    origemLinhagem = anterior.getString('proposta_origem') || anterior.getString('proposta_id')
    substituirAoFinal = anterior
    try {
      condicoesAnteriores = JSON.parse(anterior.getString('condicoes') || '{}')
    } catch (err) {
      condicoesAnteriores = null
    }
    try {
      amostrasAnteriores = JSON.parse(anterior.getString('amostras') || '[]')
    } catch (err) {
      amostrasAnteriores = null
    }
  }

  if (ehRollback) {
    const minimo = papelMinimoDaMatriz('rollback_proposta')
    if (!minimo) {
      throw new BadRequestError(
        'Ação "rollback_proposta" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
      )
    }
    const nivelMinimo = NIVEL_PAPEL[minimo] !== undefined ? NIVEL_PAPEL[minimo] : 99
    if (nivelDoPapel < nivelMinimo) {
      throw new BadRequestError(
        'Seu papel (' +
          (papel || 'sem papel') +
          ') não restaura versão — exige ' +
          minimo +
          ' (RN-3.008).',
      )
    }
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Rollback exige motivo (mín. 10 caracteres) — ele é o recibo da auditoria.',
      )
    }
    const saindo = lerPropostaPorNumero(rollbackNum)
    if (!saindo) {
      throw new BadRequestError('Proposta ' + rollbackNum + ' não encontrada.')
    }
    // ACHADO REAL do TDD (02/11): quem sai de cena é a versão ATUAL (a que está sendo
    // trocada), não a versão de onde o conteúdo é copiado. Antes, o rollback substituía a
    // origem e deixava DUAS vigentes na linhagem.
    substituirAoFinal = saindo
    const linhagem = saindo.getString('proposta_origem') || saindo.getString('proposta_id')
    const versaoSaindo = saindo.getInt('versao') || 1
    // "última versão aprovada" = a revisada mais recente ANTERIOR a esta na mesma linhagem
    // (revisada = passou pela revisão do vendedor e ficou pronta para envio).
    let alvo = null
    let maiorVersao = versaoSaindo
    try {
      const todas = $app.findRecordsByFilter(
        'propostas',
        "(proposta_origem = '" + linhagem + "' || proposta_id = '" + linhagem + "')",
        '-versao,-created',
        100,
        0,
      )
      for (const v of todas) {
        const vv = v.getInt('versao') || 1
        if (vv > maiorVersao) maiorVersao = vv
        if (vv >= versaoSaindo) continue
        // ACHADO REAL do TDD (02/11): ao gerar a versão seguinte, a anterior vira
        // `substituida` — e o estado sozinho deixava de reconhecer a versão que FOI
        // revisada. "Última versão aprovada" é quem PASSOU pela revisão (revisado_em),
        // mesmo que hoje esteja substituída.
        const foiRevisada =
          v.getString('estado') === 'revisada' ||
          v.getString('estado') === 'enviada' ||
          !!v.getString('revisado_em') ||
          !!v.getString('revisado_por')
        if (!foiRevisada) continue
        if (!alvo) alvo = v
      }
    } catch (err) {
      console.error('propostas: falha ao ler linhagem', err)
    }
    if (!alvo) {
      throw new BadRequestError(
        'Não há versão revisada anterior a ' +
          rollbackNum +
          ' nesta linhagem — sem versão aprovada, não há o que restaurar (CA-3-011).',
      )
    }
    if (alvo.getString('pedido_id') !== pedidoId) {
      throw new BadRequestError(
        'A versão a restaurar é de outro pedido — rollback não cruza pedido.',
      )
    }
    anterior = alvo // a restaurada é a ORIGEM DO CONTEÚDO (não é ela que sai de cena)
    versaoNova = maiorVersao + 1
    origemLinhagem = linhagem
    restauradaDe = alvo.getString('proposta_id')
    // `substituirAoFinal` = a versão ATUAL (a que está sendo trocada), definida acima.
  }

  const pendencias = []
  function pend(codigo, rotulo, bloqueia, dono) {
    pendencias.push({
      codigo: codigo,
      rotulo: rotulo,
      bloqueia_envio: bloqueia === true,
      dono: dono || '',
    })
  }

  // ---- condições de pagamento (padrão 80/20, decisão do champion 29/10) ----
  const PADRAO_ACEITE = 80
  const PADRAO_TERMINO = 20
  let aceitePct = PADRAO_ACEITE
  let terminoPct = PADRAO_TERMINO
  let credito = 0
  try {
    const c = body.condicoes
    if (c && typeof c === 'object') {
      if (c.aceite_pct !== undefined && c.aceite_pct !== null && c.aceite_pct !== '')
        aceitePct = Number(c.aceite_pct)
      if (c.termino_pct !== undefined && c.termino_pct !== null && c.termino_pct !== '')
        terminoPct = Number(c.termino_pct)
      if (c.credito !== undefined && c.credito !== null && c.credito !== '')
        credito = Number(c.credito)
    }
  } catch (err) {
    console.error('propostas: condições inválidas', err)
  }
  if (isNaN(aceitePct) || isNaN(terminoPct) || isNaN(credito)) {
    throw new BadRequestError(
      'Condições de pagamento inválidas — aceite(%) e término(%) precisam ser números e o crédito, um valor em R$.',
    )
  }
  if (aceitePct + terminoPct !== 100) {
    throw new BadRequestError(
      'As parcelas de pagamento precisam somar 100% (recebido: ' +
        aceitePct +
        '% + ' +
        terminoPct +
        '%). O padrão da Florus é 80% no aceite e 20% no término da produção.',
    )
  }
  if (credito < 0) {
    throw new BadRequestError('O crédito a abater não pode ser negativo.')
  }
  let desvioCondicoes =
    aceitePct !== PADRAO_ACEITE || terminoPct !== PADRAO_TERMINO || credito !== 0

  // ---- blocos de conteúdo aprovado ----
  const ESTRUTURAIS = ['capa', 'escopo', 'investimento', 'condicoes', 'proximos_passos']
  const blocosAprovados = []
  try {
    const recs = $app.findRecordsByFilter(
      'conteudos',
      "tipo = 'proposta' && status = 'aprovado'",
      'ordem,created',
      100,
      0,
    )
    for (const c of recs) {
      if (c.getString('substituido_por')) continue
      blocosAprovados.push(c)
    }
  } catch (err) {
    console.error('propostas: falha ao ler conteúdos aprovados', err)
  }

  // ---- produtos: recomputo server-side a partir do catálogo aprovado ----
  let itensPedido = []
  try {
    itensPedido = JSON.parse(pedido.getString('produtos') || '[]')
  } catch (err) {
    console.error('propostas: produtos do pedido inválidos', err)
  }
  const servicosCad = {}
  try {
    const comps = $app.findRecordsByFilter('componentes_investimento', 'ativo = true', '', 100, 0)
    for (const c of comps) {
      const vig = c.getString('vigencia_fim')
      if (vig && new Date(vig).getTime() < Date.now()) continue
      servicosCad[c.getString('componente_id')] = {
        nome: c.getString('nome'),
        regra: c.getString('regra'),
        valor: c.getFloat('valor'),
        fonte: c.getString('fonte'),
      }
    }
  } catch (err) {
    console.error('propostas: falha ao ler componentes', err)
  }

  // ---- T-F3-008: VINCULAÇÃO APROVADA é o que vale (regra do champion 24/11/2026) ----
  // O vendedor sugere o produto na linha e um gestor/administrador aprova. Até a aprovação, a
  // linha NÃO tem produto para a proposta: `produto_id` no pedido só é escrito no ato da
  // aprovação (hook vinculacao_produtos.js). Aqui leio a fonte autoritativa e comparo com o
  // que está no pedido — divergência é bloqueante, nunca silenciosa.
  const mapaVinculos = {}
  try {
    const vincs = $app.findRecordsByFilter(
      'vinculacoes',
      "pedido_id = '" + pedidoId + "' && estado = 'aprovada'",
      '',
      200,
      0,
    )
    for (const v of vincs) {
      mapaVinculos[v.getString('item_id')] = v.getString('produto_id')
    }
  } catch (err) {
    console.error('propostas: falha ao ler vinculações aprovadas', err)
  }

  const linhas = []
  const totais = { formulacao: 0, anvisa: 0, servicos: 0, total: 0 }
  for (const it of itensPedido) {
    // A vinculação aprovada manda sobre o campo do pedido (que é só o espelho dela).
    const vinculoAprovado = mapaVinculos[String(it.id || '')] || ''
    const pid = vinculoAprovado || String(it.produto_id || '')
    const nome = String(it.produto || '')
    const tamanho = parseFloat(String(it.tamanho || '').replace(',', '.')) || 0
    const qtd = parseInt(String(it.quantidade || '').replace(/\D/g, ''), 10) || 0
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
        console.error('propostas: falha ao ler produto', pid, err)
      }
    }

    if (!prod || !tamanho || !qtd) {
      const faltas = []
      if (!prod) faltas.push('produto sem vínculo no catálogo aprovado')
      if (!tamanho) faltas.push('tamanho ausente')
      if (!qtd) faltas.push('quantidade ausente')
      linhas.push({
        item_id: it.id || '',
        produto: nome || '(sem descrição)',
        produto_id: pid,
        tamanho: tamanho || null,
        quantidade: qtd || null,
        objetivo_custo: String(it.objetivo_custo || ''),
        referencia: String(it.referencia || ''),
        preco_kg: null,
        unitario: null,
        producao: null,
        anvisa: null,
        servicos_total: null,
        total: null,
        servicos: [],
        pendencias: faltas,
      })
      // A linha sem vinculação APROVADA tem dono e caminho próprio — não é "erro de sistema".
      if (!vinculoAprovado) {
        pend(
          'vinculacao_nao_aprovada:' + (it.id || nome || 'item'),
          'A linha "' +
            (nome || '(sem descrição)') +
            '" ainda não tem produto vinculado e aprovado — o vendedor sugere na proposta e um gestor aprova antes de o preço entrar.',
          true,
          'Vendedor sugere · gestor aprova',
        )
      }
      pend(
        'linha_incompleta:' + (nome || pid || 'item'),
        'Linha sem número calculável — ' + faltas.join(' · '),
        true,
        'Vendedor (Cotação)',
      )
      continue
    }

    const precoKg = prod.getFloat('preco_kg')
    const unitario = (precoKg / 1000) * tamanho + moUn
    const producao = unitario * qtd
    const anvisaTotal = anvisaUn // ANVISA uma vez por produto (champion 20/10)
    const servicos = []
    let servicosUn = 0
    const idsServ = String(it.servicos || '')
      .split(',')
      .map(function (s) {
        return s.trim()
      })
      .filter(Boolean)
    for (const sid of idsServ) {
      const c = servicosCad[sid]
      if (c && c.regra === 'por_unidade' && c.valor > 0) {
        servicosUn += c.valor
        servicos.push({ id: sid, nome: c.nome, valor_un: c.valor, estado: 'incluido' })
      } else {
        servicos.push({ id: sid, nome: c ? c.nome : sid, valor_un: null, estado: 'pendente' })
        pend(
          'servico_sem_regra:' + sid,
          'Serviço sem regra de valor cadastrada — não foi estimado',
          true,
          'Produtos/Preços',
        )
      }
    }
    const totalLinha = producao + anvisaTotal + servicosUn * qtd
    linhas.push({
      item_id: it.id || '',
      produto: prod.getString('nome') || nome,
      produto_id: pid,
      tamanho: tamanho,
      quantidade: qtd,
      objetivo_custo: String(it.objetivo_custo || ''),
      referencia: String(it.referencia || ''),
      preco_kg: arred(precoKg),
      unitario: arred(unitario),
      producao: arred(producao),
      anvisa: arred(anvisaTotal),
      servicos_total: arred(servicosUn * qtd),
      servicos: servicos,
      total: arred(totalLinha),
      pendencias: [],
    })
    totais.formulacao += producao
    totais.anvisa += anvisaTotal
    totais.servicos += servicosUn * qtd
    totais.total += totalLinha
  }
  totais.formulacao = arred(totais.formulacao)
  totais.anvisa = arred(totais.anvisa)
  totais.servicos = arred(totais.servicos)
  totais.total = arred(totais.total)

  if (linhas.length === 0) {
    throw new BadRequestError(
      'O pedido ' +
        pedidoId +
        ' não tem nenhuma linha de produto — sem produto não há proposta a montar.',
    )
  }

  // ---- investimento vigente da Fase 2 (leitura) + divergência nomeada ----
  let investimento = null
  try {
    const found = $app.findRecordsByFilter(
      'investimento',
      "pedido_id = '" + pedidoId + "'",
      '-versao',
      5,
      0,
    )
    for (const inv of found) {
      if (inv.getString('substituido_por')) continue
      investimento = inv
      break
    }
  } catch (err) {
    console.error('propostas: falha ao ler investimento', err)
  }
  let investimentoEstado = ''
  if (!investimento) {
    pend(
      'investimento_ausente',
      'Investimento ainda não calculado para este pedido — os valores da proposta foram calculados agora pelo servidor, mas ainda não passaram pelo motor de investimento (gestor).',
      false,
      'Gestor (Investimento)',
    )
  } else {
    investimentoEstado = investimento.getString('estado')
    let linhasInv = []
    try {
      linhasInv = JSON.parse(investimento.getString('total_linhas') || '[]')
    } catch (err) {
      linhasInv = []
    }
    const divergencias = []
    for (const l of linhas) {
      if (l.total === null) continue
      let achou = null
      for (const li of linhasInv) {
        if (String(li.item_id || '') === String(l.item_id || '')) {
          achou = li
          break
        }
      }
      if (achou && achou.total !== null && Math.abs(Number(achou.total) - l.total) > 0.01) {
        divergencias.push(
          l.produto + ' — investimento ' + brl(Number(achou.total)) + ' · proposta ' + brl(l.total),
        )
      }
    }
    if (divergencias.length > 0) {
      pend(
        'revisao_de_preco',
        'Preço divergente entre o investimento vigente e o catálogo atual: ' +
          divergencias.join(' | ') +
          ' — a proposta NÃO envia até a divergência ser resolvida (RN-3.007).',
        true,
        'Produtos/Preços (trilha de preço)',
      )
    }
    const pInv = investimento.getString('pendencias') || ''
    if (pInv.indexOf('politica_ausente') >= 0) {
      pend(
        'politica_investimento_ausente',
        'Política de investimento (I6) não cadastrada — o investimento nasce em revisao_de_preco. Não invalida os números desta proposta; a comparação com os pisos fica pendente.',
        false,
        'Fábio (admin)',
      )
    }
  }

  // ---- pendências de conteúdo (nomeadas, uma por bloco) ----
  const mapaBlocos = {}
  for (const b of blocosAprovados) mapaBlocos[b.getString('bloco')] = b
  const ORDEM_BLOCOS = [
    'capa',
    'entendimento',
    'escopo',
    'materias_primas',
    'investimento',
    'procedimentos',
    'condicoes',
    'proximos_passos',
  ]
  for (const nomeBloco of ORDEM_BLOCOS) {
    if (!mapaBlocos[nomeBloco]) {
      const estrutural = ESTRUTURAIS.indexOf(nomeBloco) >= 0
      pend(
        'conteudo_ausente:' + nomeBloco,
        'Bloco “' +
          nomeBloco +
          '” sem versão aprovada' +
          (estrutural
            ? ' — é bloco obrigatório da proposta, então o envio fica bloqueado.'
            : ' — bloco complementar: a proposta segue sem ele até o conteúdo ser aprovado.'),
        estrutural,
        nomeBloco === 'materias_primas'
          ? 'Regulatório/Qualidade'
          : nomeBloco === 'procedimentos'
            ? 'Marketing/Produtos'
            : 'Fábio (conteúdo)',
      )
    }
  }

  // ---- condições herdadas (nova versão / rollback) ----
  // Decisão do champion 02/11: a versão nova NASCE com as condições da anterior como ponto de
  // partida — o que o cliente já negociou não se perde. Condições fora do padrão continuam
  // "aguardando aprovação de gestor": a herança não vale como aprovação nova.
  if (anterior && !ehRollback) {
    try {
      if (condicoesAnteriores && condicoesAnteriores.aceite_pct !== undefined) {
        aceitePct = Number(condicoesAnteriores.aceite_pct)
        terminoPct = 100 - aceitePct
        credito = Number(condicoesAnteriores.credito || 0)
        if (isNaN(aceitePct) || isNaN(terminoPct) || isNaN(credito)) {
          aceitePct = PADRAO_ACEITE
          terminoPct = PADRAO_TERMINO
          credito = 0
        }
      }
    } catch (err) {
      console.error('propostas: condições da versão anterior inválidas', err)
    }
  }
  const desvioHerdado =
    aceitePct !== PADRAO_ACEITE || terminoPct !== PADRAO_TERMINO || credito !== 0
  if (desvioHerdado && aceitePct >= 0 && terminoPct >= 0) {
    desvioCondicoes = true
  }

  // ---- condições de pagamento com valores ----
  const sinalValor = arred((totais.total * aceitePct) / 100)
  const saldoValor = arred(totais.total - sinalValor - credito)
  if (saldoValor < 0) {
    throw new BadRequestError(
      'O crédito informado (' +
        brl(credito) +
        ') é maior que o valor restante depois do sinal — revise as condições de pagamento.',
    )
  }
  if (desvioCondicoes) {
    pend(
      'condicoes_aguardando_aprovacao',
      'Condições de pagamento fora do padrão Florus (' +
        PADRAO_ACEITE +
        '% no aceite / ' +
        PADRAO_TERMINO +
        '% no término) — aguardando aprovação de um gestor. Sem aprovação a proposta não envia.',
      true,
      'Gestor (aprovação de condições)',
    )
  }

  // ---- AMOSTRAS APROVADAS (correção do champion 30/10) ----
  // Indicar quais amostras o cliente aprovou é CONDIÇÃO para a Florus aceitar a proposta —
  // não é logística de amostra: é conteúdo do documento. A tabela vai na proposta com
  // ID · descrição · lote · validade e o cliente indica nela o que aprovou, antes de assinar.
  // PRÉ-PREENCHIMENTO (decisão do champion 30/10): a lista nasce a partir dos PRODUTOS da
  // proposta — ID e descrição vêm do catálogo; o vendedor completa lote e validade.
  const amostras = []
  for (const l of linhas) {
    amostras.push({
      produto_id: l.produto_id || '',
      descricao: l.produto || '',
      lote: '',
      validade: '',
      aprovada: false,
    })
  }
  // T-F3-004 (decisão do champion 02/11): nova versão e rollback HERDAM as amostras já
  // registradas — lote e validade foram digitados por uma pessoa e não se redigitam. Amostra
  // de produto que saiu do pedido não é herdada (o documento mostra o que está na proposta);
  // produto novo entra em branco no fim da lista, para o vendedor completar.
  let amostrasHerdadas = 0
  if (anterior && amostrasAnteriores && amostrasAnteriores.length) {
    const mapaHerdado = {}
    for (const a of amostrasAnteriores) {
      if (a && a.produto_id) mapaHerdado[String(a.produto_id)] = a
    }
    for (const atual of amostras) {
      const velha = mapaHerdado[atual.produto_id]
      if (!velha) continue
      atual.descricao = String(velha.descricao || atual.descricao || '')
      atual.lote = String(velha.lote || '')
      atual.validade = String(velha.validade || '')
      atual.aprovada = velha.aprovada === true
      amostrasHerdadas++
    }
  }
  try {
    // ACHADO REAL (30/10, duas voltas): `body.amostras` NÃO chega utilizável no hook (ora
    // string JSON — e `for...of` na string iterava os CARACTERES, gravando 87 amostras em
    // branco — ora vazio). O caminho confiável é o CAMPO do registro, que o PocketBase já
    // vincula do corpo: JSONField lido como texto e decodificado.
    let bruto = r.getString('amostras')
    try {
      bruto = bruto ? JSON.parse(bruto) : []
    } catch (e) {
      bruto = []
    }
    if ((!bruto || !bruto.length) && body.amostras) {
      bruto = body.amostras
      if (typeof bruto === 'string') {
        try {
          bruto = JSON.parse(bruto)
        } catch (e2) {
          bruto = []
        }
      }
    }
    if (bruto && bruto.length && typeof bruto !== 'string') {
      // o que veio do registro MANDA sobre o pré-preenchimento; lista vazia não apaga a base
      const vindas = []
      for (const a of bruto) {
        if (!a || typeof a !== 'object') continue
        vindas.push({
          produto_id: String(a.produto_id || ''),
          descricao: String(a.descricao || a.produto || '').trim(),
          lote: String(a.lote || '').trim(),
          validade: String(a.validade || '').trim(),
          aprovada: a.aprovada === true,
        })
      }
      if (vindas.length > 0) {
        amostras.length = 0
        for (const v of vindas) amostras.push(v)
      }
    }
  } catch (err) {
    console.error('propostas: amostras inválidas', err)
  }
  // ORDEM DO PROCESSO (champion 25/11/2026): a proposta comercial existe para o cliente ver o
  // VALOR do projeto. As amostras são geradas e enviadas DEPOIS de o cliente aprovar os
  // valores, e o aceite vem depois do teste da amostra (que pode ser recusada e repetida).
  // Portanto o registro de amostra é LEMBRETE do aceite, nunca bloqueio: faltar lote e
  // validade aqui NÃO impede revisar nem enviar a proposta. Antes disto o hook invertia a
  // ordem e prendia a proposta em rascunho esperando dado que só nasce na produção.
  if (amostras.length === 0) {
    pend(
      'amostras_nao_registradas',
      'Amostras a registrar no aceite — depois de o cliente aprovar os valores e testar a amostra, o ID, a descrição, o lote e a validade de cada uma entram nesta tabela. Este registro não impede enviar a proposta.',
      false,
      'Vendedor (amostras, no aceite)',
    )
  } else {
    const incompletas = []
    for (const a of amostras) {
      const faltando = []
      if (!a.produto_id) faltando.push('ID')
      if (!a.descricao) faltando.push('descrição')
      if (!a.lote) faltando.push('lote')
      if (!a.validade) faltando.push('validade')
      if (faltando.length > 0) {
        incompletas.push(
          (a.descricao || a.produto_id || 'amostra') + ' (falta ' + faltando.join(', ') + ')',
        )
      }
    }
    if (incompletas.length > 0) {
      pend(
        'amostras_incompletas',
        'Amostras sem lote/validade ainda — normal nesta etapa: o lote nasce na produção, depois do aceite. Complete quando a amostra for enviada: ' +
          incompletas.join(' · '),
        false,
        'Vendedor (amostras, no aceite)',
      )
    }
    let semAprovacao = 0
    for (const a of amostras) if (!a.aprovada) semAprovacao++
    if (semAprovacao > 0) {
      pend(
        'amostras_sem_aprovacao',
        'Amostra(s) sem aprovação do cliente registrada (' +
          semAprovacao +
          ') — o cliente indica no retorno assinado quais aprovou.',
        false,
        'Cliente (no aceite)',
      )
    }
  }

  // ---- validade (padrão 15 dias — decisão do champion 29/10) ----
  let validadeDias = 15
  const vd = r.getInt('validade_dias')
  if (vd && vd > 0 && vd <= 365) validadeDias = vd
  const dataProposta = agora
  const validadeAte = new Date(dataProposta.getTime() + validadeDias * 24 * 60 * 60 * 1000)

  // ---- numeração ANO-#### (mesmo padrão da proposta comercial da Florus) ----
  let propostaId = r.getString('proposta_id')
  if (!propostaId) {
    const ano = String(dataProposta.getFullYear())
    let maxSeq = 0
    try {
      const todos = $app.findRecordsByFilter(
        'propostas',
        'proposta_id ~ "' + ano + '-"',
        '',
        500,
        0,
      )
      for (const t of todos) {
        const s = t.getString('proposta_id')
        const partes = s.split('-')
        if (partes.length === 2 && partes[0] === ano) {
          const n = parseInt(partes[1], 10)
          if (!isNaN(n) && n > maxSeq) maxSeq = n
        }
      }
    } catch (err) {
      console.error('propostas: falha ao calcular sequência', err)
    }
    propostaId = ano + '-' + String(maxSeq + 1).padStart(4, '0')
    r.set('proposta_id', propostaId)
  }

  // ---- resolve os marcadores {{...}} e congela os blocos ----
  const vendedorNome = auth
    ? auth.get('name') || auth.get('email') || ''
    : r.getString('responsavel_nome')
  const endereco = [
    pedido.getString('endereco_rua'),
    pedido.getString('endereco_numero'),
    pedido.getString('endereco_complemento'),
    pedido.getString('endereco_bairro'),
    pedido.getString('endereco_cidade'),
    pedido.getString('endereco_estado'),
  ]
    .filter(function (x) {
      return x && String(x).trim()
    })
    .join(', ')
  const mapa = {
    numero_proposta: propostaId,
    data_proposta: dataBR(dataProposta),
    validade_proposta: dataBR(validadeAte),
    vendedor: vendedorNome,
    razao_social: pedido.getString('razao_social'),
    cnpj:
      pedido.getString('cnpj') +
      (pedido.getString('inscricao_estadual')
        ? ' · IE ' + pedido.getString('inscricao_estadual')
        : ''),
    contato: pedido.getString('contato_nome'),
    cargo: pedido.getString('contato_cargo'),
    celular: pedido.getString('contato_celular'),
    email: pedido.getString('contato_email'),
    endereco: endereco,
    credito: credito > 0 ? brl(credito) : 'R$ 0,00 (sem crédito a abater)',
    sinal: brl(sinalValor) + ' (' + aceitePct + '% no aceite da proposta)',
    saldo: brl(saldoValor) + ' (' + terminoPct + '% no término da produção)',
  }
  const blocosSnapshot = []
  for (const b of blocosAprovados) {
    const chave = b.getString('bloco')
    let corpo = b.getString('corpo') || ''
    for (const k of Object.keys(mapa)) {
      const valor = mapa[k] === null || mapa[k] === undefined ? '' : String(mapa[k])
      corpo = corpo.split('{{' + k + '}}').join(valor)
    }
    const vigBruta = b.getString('vigencia_fim')
    if (vigBruta && new Date(vigBruta).getTime() < Date.now()) {
      pend(
        'conteudo_vencido:' + b.getString('conteudo_id'),
        'Bloco “' +
          chave +
          '” está com a vigência vencida (' +
          dataBR(vigBruta) +
          ') — renovar o conteúdo antes de enviar.',
        ESTRUTURAIS.indexOf(chave) >= 0,
        'Fábio (conteúdo)',
      )
    }
    blocosSnapshot.push({
      conteudo_id: b.getString('conteudo_id'),
      bloco: chave,
      titulo: b.getString('titulo'),
      versao: b.getInt('versao'),
      corpo: corpo,
      corpo_bruto: b.getString('corpo') || '',
      fonte: b.getString('fonte'),
      vigencia_fim: vigBruta,
      exige_assinatura: b.getBool('exige_assinatura') === true,
    })
  }
  blocosSnapshot.sort(function (a, b) {
    const ia = ORDEM_BLOCOS.indexOf(a.bloco)
    const ib = ORDEM_BLOCOS.indexOf(b.bloco)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })

  // ---- congela ----
  r.set('proposta_id', propostaId)
  r.set('estado', 'rascunho') // RN-3.005 — nasce rascunho, SEMPRE (inclusive nova versão e rollback)
  r.set('versao', versaoNova)
  if (origemLinhagem && origemLinhagem !== propostaId) {
    r.set('proposta_origem', origemLinhagem)
  }
  if (restauradaDe) {
    r.set('rollback_de', restauradaDe)
  }
  // A versão nova aponta para a anterior pela coluna de linhagem (versao_anterior), sem
  // substituir ninguém: quem substitui é a ANTERIOR, que passa a apontar para esta.
  if (anterior && ehNovaVersao) {
    r.set('versao_anterior', anterior.getString('proposta_id'))
  }
  r.set('cliente_nome', pedido.getString('razao_social') || pedido.getString('nome_fantasia'))
  r.set('nome_projeto', pedido.getString('nome_projeto'))
  r.set('blocos', JSON.stringify(blocosSnapshot))
  r.set('amostras', JSON.stringify(amostras))
  r.set('produtos', JSON.stringify(linhas))
  r.set('totais', JSON.stringify(totais))
  r.set('investimento_id', investimento ? investimento.id : '')
  r.set('investimento_estado', investimentoEstado)
  r.set(
    'condicoes',
    JSON.stringify({
      aceite_pct: aceitePct,
      termino_pct: terminoPct,
      credito: credito,
      sinal_valor: sinalValor,
      saldo_valor: saldoValor,
      total: totais.total,
      padrao: { aceite_pct: PADRAO_ACEITE, termino_pct: PADRAO_TERMINO },
      descricao:
        aceitePct +
        '% no aceite da proposta (' +
        brl(sinalValor) +
        ') e ' +
        terminoPct +
        '% no término da produção, antes da saída das mercadorias (' +
        brl(saldoValor) +
        ')',
    }),
  )
  r.set('condicoes_estado', desvioCondicoes ? 'aguardando_aprovacao' : 'padrao')
  r.set('validade_dias', validadeDias)
  r.set('data_proposta', dataProposta.toISOString())
  r.set('validade_ate', validadeAte.toISOString())
  r.set('pendencias', JSON.stringify(pendencias))
  const bloqueantes = []
  for (const p of pendencias) if (p.bloqueia_envio) bloqueantes.push(p.codigo)
  r.set('pendencias_envio', JSON.stringify(bloqueantes))
  r.set('fonte', 'Pedido ' + pedidoId + ' + catálogo aprovado + conteúdo aprovado (SPEC-3-002)')

  // ---- ROLLBACK restaura o CONTEÚDO aprovado, não remonta (RN-3.008) ----
  // Remontar traria preço/conteúdo NOVOS para o lugar de um documento que já foi aprovado —
  // o oposto de "voltar para a última versão aprovada". Aqui o snapshot da versão revisada é
  // copiado inteiro; só numeração, linhagem, estado e data são desta versão.
  if (ehRollback && anterior) {
    r.set('blocos', anterior.getString('blocos') || '[]')
    r.set('produtos', anterior.getString('produtos') || '[]')
    r.set('totais', anterior.getString('totais') || '{}')
    r.set('amostras', anterior.getString('amostras') || '[]')
    r.set('condicoes', anterior.getString('condicoes') || '{}')
    r.set('condicoes_estado', anterior.getString('condicoes_estado') || 'padrao')
    r.set('investimento_id', anterior.getString('investimento_id'))
    r.set('investimento_estado', anterior.getString('investimento_estado'))
    r.set('cliente_nome', anterior.getString('cliente_nome'))
    r.set('nome_projeto', anterior.getString('nome_projeto'))
    r.set('validade_dias', anterior.getInt('validade_dias') || validadeDias)
    // pendências de CONTEÚDO/validade continuam valendo no dia da restauração: um bloco que
    // venceu depois não volta a valer só porque a proposta é antiga.
    const herdadas = []
    try {
      const antes = JSON.parse(anterior.getString('pendencias') || '[]')
      for (const p of antes) {
        if (!p) continue
        const cod = String(p.codigo || '')
        if (cod.indexOf('conteudo_vencido:') === 0) continue // reavaliado abaixo
        if (cod === 'investimento_ausente' || cod === 'revisao_de_preco') continue
        if (cod === 'politica_investimento_ausente') {
          herdadas.push(p)
          continue
        }
        if (cod === 'linha_incompleta:' || cod === 'servico_sem_regra:') {
          herdadas.push(p)
          continue
        }
        if (cod === 'condicoes_aguardando_aprovacao') continue // reavaliado abaixo
        if (
          cod === 'amostras_nao_registradas' ||
          cod === 'amostras_incompletas' ||
          cod === 'amostras_sem_aprovacao'
        )
          continue // reavaliado abaixo
        if (cod.indexOf('conteudo_ausente:') === 0) {
          herdadas.push(p)
          continue
        }
      }
    } catch (err) {
      console.error('propostas: pendências da versão restaurada inválidas', err)
    }
    // reconfere os blocos restaurados contra a vigência de HOJE e as amostras restauradas
    const blocosDoSnapshot = []
    try {
      const bs = JSON.parse(r.getString('blocos') || '[]')
      for (const b of bs) if (b) blocosDoSnapshot.push(b)
    } catch (err) {
      console.error('propostas: blocos restaurados inválidos', err)
    }
    const mapaVigente = {}
    for (const b of blocosAprovados) mapaVigente[b.getString('bloco')] = b
    const blocosPresentes = {}
    for (const b of blocosDoSnapshot) blocosPresentes[String(b.bloco)] = true
    for (const nomeBloco of ORDEM_BLOCOS) {
      if (blocosPresentes[nomeBloco]) {
        let achou = false
        for (const p of herdadas)
          if (p && p.codigo === 'conteudo_vencido:' + nomeBloco) achou = true
        const atual = mapaVigente[nomeBloco]
        const vig = atual ? atual.getString('vigencia_fim') : ''
        if (vig && new Date(vig).getTime() < Date.now()) {
          herdadas.push({
            codigo: 'conteudo_vencido:' + nomeBloco,
            rotulo:
              'Bloco “' +
              nomeBloco +
              '” está com a vigência vencida (' +
              dataBR(vig) +
              ') — renovar o conteúdo antes de enviar.',
            bloqueia_envio: ESTRUTURAIS.indexOf(nomeBloco) >= 0,
            dono: 'Fábio (conteúdo)',
          })
        }
      }
    }
    const amRestauradas = []
    try {
      const lista = JSON.parse(r.getString('amostras') || '[]')
      for (const a of lista) if (a && typeof a === 'object') amRestauradas.push(a)
    } catch (err) {
      console.error('propostas: amostras restauradas inválidas', err)
    }
    if (amRestauradas.length === 0) {
      herdadas.push({
        codigo: 'amostras_nao_registradas',
        rotulo:
          'Amostras a registrar no aceite — a tabela do documento é preenchida depois do teste da amostra. Não impede enviar a proposta.',
        bloqueia_envio: false,
        dono: 'Vendedor (amostras, no aceite)',
      })
    } else {
      const faltandoAmostra = []
      for (const a of amRestauradas) {
        const falta = []
        if (!a.produto_id) falta.push('ID')
        if (!a.descricao) falta.push('descrição')
        if (!a.lote) falta.push('lote')
        if (!a.validade) falta.push('validade')
        if (falta.length > 0)
          faltandoAmostra.push(
            (a.descricao || a.produto_id || 'amostra') + ' (falta ' + falta.join(', ') + ')',
          )
      }
      if (faltandoAmostra.length > 0) {
        herdadas.push({
          codigo: 'amostras_incompletas',
          rotulo:
            'Amostras sem lote/validade ainda — o lote nasce na produção, depois do aceite. Complete quando a amostra for enviada: ' +
            faltandoAmostra.join(' · '),
          bloqueia_envio: false,
          dono: 'Vendedor (amostras, no aceite)',
        })
      }
      let semAprov = 0
      for (const a of amRestauradas) if (!a.aprovada) semAprov++
      if (semAprov > 0) {
        herdadas.push({
          codigo: 'amostras_sem_aprovacao',
          rotulo:
            'Amostra(s) sem aprovação do cliente registrada (' +
            semAprov +
            ') — o cliente indica no retorno assinado quais aprovou.',
          bloqueia_envio: false,
          dono: 'Cliente (no aceite)',
        })
      }
    }
    const condicoesRestauradas = r.getString('condicoes_estado')
    if (condicoesRestauradas === 'aguardando_aprovacao') {
      herdadas.push({
        codigo: 'condicoes_aguardando_aprovacao',
        rotulo:
          'Condições de pagamento fora do padrão Florus (80% no aceite / 20% no término) — aguardando aprovação de um gestor. Sem aprovação a proposta não envia.',
        bloqueia_envio: true,
        dono: 'Gestor (aprovação de condições)',
      })
    }
    r.set('pendencias', JSON.stringify(herdadas))
    const bloqRestaurados = []
    for (const p of herdadas) if (p && p.bloqueia_envio) bloqRestaurados.push(p.codigo)
    r.set('pendencias_envio', JSON.stringify(bloqRestaurados))
    r.set('fonte', 'Restauração da proposta ' + restauradaDe + ' (rollback, SPEC-3-002 RN-3.008)')
  }

  // LIÇÃO T-F1-009: e.next() PRIMEIRO cria o registro; auditoria depois (sem evento órfão)
  const res = e.next()

  // ---- substituição da anterior (RN-3.006): só DEPOIS de a nova existir ----
  // A anterior vira `substituida` e aponta para a nova. Nada é apagado; o histórico fica
  // inteiro e o vínculo é visível nas duas pontas.
  if (substituirAoFinal && (ehNovaVersao || ehRollback)) {
    try {
      substituirAoFinal.set('estado', 'substituida')
      substituirAoFinal.set('substituido_por', propostaId)
      $app.save(substituirAoFinal)
    } catch (err) {
      console.error('propostas: falha ao marcar a anterior como substituída', err)
      throw new BadRequestError(
        'A versão nova ' +
          propostaId +
          ' foi criada, mas não foi possível marcar a anterior como substituída. Regularize antes de seguir: as duas aparecem como vigentes.',
      )
    }
  }

  if (ehRollback) {
    registrar(
      'rollback_proposta',
      'versao',
      rollbackNum,
      propostaId + ' (conteúdo de ' + restauradaDe + ')',
      'permitido',
      motivo,
    )
  } else if (ehNovaVersao) {
    registrar(
      'nova_versao_proposta',
      'versao',
      anterior ? anterior.getString('proposta_id') + ' v' + (versaoNova - 1) : '',
      propostaId + ' v' + versaoNova,
      'permitido',
      motivo,
    )
  } else {
    registrar(
      'montar_proposta',
      'estado',
      '',
      'rascunho v1 · ' + propostaId,
      'permitido',
      motivo || 'Montagem da proposta a partir do pedido ' + pedidoId,
    )
  }
  return res
}, 'propostas')

// =============================== UPDATE ===============================
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'propostas') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const body = e.requestInfo().body || {}
  const acao = body.acao || ''
  const motivo = body.motivo || ''
  const papel = auth ? auth.get('role') || '' : ''
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function brl2(v) {
    return (
      'R$ ' +
      (Math.round(v * 100) / 100)
        .toFixed(2)
        .replace('.', ',')
        .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    )
  }
  function registrar(acaoEv, campo, antes, depois, resultado, motivoEv) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acaoEv)
      ev.set('pedido_id_ref', r.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('propostas: falha ao registrar evento', acaoEv, err)
    }
  }
  function negar(acaoEv, mensagem, motivoEv) {
    registrar(
      acaoEv,
      'estado',
      original.getString('estado'),
      r.getString('estado'),
      'negado',
      motivoEv,
    )
    throw new BadRequestError(mensagem)
  }
  function recalcPendencias(novas) {
    r.set('pendencias', JSON.stringify(novas))
    const bloq = []
    for (const p of novas) if (p && p.bloqueia_envio) bloq.push(p.codigo)
    r.set('pendencias_envio', JSON.stringify(bloq))
  }
  function lerPendencias() {
    try {
      return JSON.parse(original.getString('pendencias') || '[]')
    } catch (err) {
      return []
    }
  }

  const estadoAntes = original.getString('estado')
  const estadoNovo = r.getString('estado')

  // ============ FAIL-CLOSED DE AÇÃO (defeito real encontrado 24/11/2026) ============
  // O QUE ACONTECIA: qualquer `acao` que este hook não conhecia atravessava o arquivo
  // inteiro e saía pelo `return e.next()` do fim — o PocketBase respondia 200 e gravava o
  // que tivesse vindo no corpo. Prova do defeito: PATCH com `acao: "acao_que_nao_existe"`
  // devolvia 200 e nenhuma validação rodava.
  // POR QUE ISSO É GRAVE: quando a tela pede uma ação com nome errado (ou que ainda não
  // existe, como o `aprovar_folder` que eu chamei no ensaio), ela recebe "sucesso" e a
  // pessoa acredita que o ato aconteceu — um documento não aprovado pode seguir achando
  // que foi. É o oposto da RN-2.019: sem autorização definida, a ação NÃO acontece.
  // A REGRA AGORA: só passa ação DESTA lista; qualquer outra é NEGADA com motivo nomeado
  // e evento na trilha. Lista levantada lendo o que as telas realmente enviam
  // (PropostaPainel, EnvioPainel) — nenhuma ação inventada, nenhuma esquecida.
  const ACOES_DESTA_COLECAO = [
    'alterar_condicoes',
    'aprovar_condicoes',
    'registrar_amostras',
    'revisar',
  ]
  if (acao && ACOES_DESTA_COLECAO.indexOf(acao) < 0) {
    negar(
      'acao_desconhecida',
      'A ação "' +
        acao +
        '" não existe nesta etapa do sistema — nada foi alterado. As ações válidas para a ' +
        'proposta são: ' +
        ACOES_DESTA_COLECAO.join(', ') +
        '. Se você chegou aqui por um botão da tela, ele está desatualizado: recarregue a página.',
      'Ação desconhecida negada por padrão (fail-closed). Nenhuma alteração foi gravada.',
    )
  }

  // ---- snapshot imutável: o documento congelado não é editado no lugar (RN-3.006) ----
  // ACHADO REAL (30/10): este bloco ficava ANTES das ações e barrava `registrar_amostras`, que
  // legitimamente altera o campo do snapshot enquanto a proposta é rascunho. Cada ação tem a
  // sua própria checagem de estado; aqui só as alterações NÃO declaradas são negadas.
  // T-F3-004: `nova_versao` e `rollback` NÃO são edição no lugar — cada um CRIA uma proposta
  // nova (com número e versão próprios) e a anterior fica preservada. A mensagem agora diz
  // também AONDE está o caminho, que é o que faltava quando o vendedor tentava corrigir.
  const ACOES_QUE_MEXEM_NO_SNAPSHOT = ['registrar_amostras']
  if (
    ACOES_QUE_MEXEM_NO_SNAPSHOT.indexOf(acao) < 0 &&
    (r.getString('blocos') !== original.getString('blocos') ||
      r.getString('produtos') !== original.getString('produtos') ||
      r.getString('totais') !== original.getString('totais') ||
      r.getString('amostras') !== original.getString('amostras') ||
      r.getString('proposta_id') !== original.getString('proposta_id') ||
      r.getString('pedido_id') !== original.getString('pedido_id') ||
      r.getString('vendedor_id') !== original.getString('vendedor_id'))
  ) {
    negar(
      'editar_proposta',
      'O documento da proposta ' +
        original.getString('proposta_id') +
        ' não é editado no lugar. Para corrigir, use o botão “Criar nova versão”: ele monta outra proposta com número e versão próprios e deixa esta guardada como substituída (RN-3.006).',
      'Tentativa de editar snapshot da proposta (blocos/produtos/totais) — negada; caminho é nova versão.',
    )
  }

  // ---- SEGURANÇA (18/12/2026): campos calculados pelo servidor não vêm do navegador ----
  // Condições, estado das condições e pendências são escritos SOMENTE pelas ações deste hook
  // (alterar_condicoes, aprovar_condicoes, revisar, registrar_amostras). Nenhuma tela os envia
  // no corpo. Se vierem, é tentativa de pular a aprovação do gestor ou zerar pendência.
  const CAMPOS_DO_SERVIDOR = ['condicoes', 'condicoes_estado', 'pendencias', 'pendencias_envio']
  for (const campoServ of CAMPOS_DO_SERVIDOR) {
    if (Object.prototype.hasOwnProperty.call(body || {}, campoServ)) {
      negar(
        'editar_proposta',
        'Condições e pendências da proposta só mudam pelos botões da tela (alterar condições, aprovar, revisar).',
        'Tentativa de gravar o campo ' + campoServ + ' direto pela API — negada.',
      )
    }
  }

  // ---- alterar condições de pagamento ----
  if (acao === 'alterar_condicoes') {
    if (estadoAntes === 'revisada' || estadoAntes === 'enviada') {
      negar(
        'alterar_condicoes_proposta',
        'Condições de uma proposta revisada não mudam no lugar — gere uma nova versão (T-F3-004) para preservar o que o cliente recebeu.',
        'Tentativa de alterar condições de proposta já revisada.',
      )
    }
    let cAtual = {}
    try {
      cAtual = JSON.parse(original.getString('condicoes') || '{}')
    } catch (err) {
      cAtual = {}
    }
    const total = Number(cAtual.total || 0)
    const aceite = Number(body.aceite_pct)
    const termino = Number(body.termino_pct)
    const credito = body.credito === undefined || body.credito === '' ? 0 : Number(body.credito)
    if (isNaN(aceite) || isNaN(termino) || isNaN(credito)) {
      throw new BadRequestError('Informe aceite(%), término(%) e crédito em números.')
    }
    if (aceite + termino !== 100) {
      throw new BadRequestError(
        'As parcelas precisam somar 100% (recebido: ' + aceite + '% + ' + termino + '%).',
      )
    }
    if (credito < 0) throw new BadRequestError('O crédito a abater não pode ser negativo.')
    const sinal = arred((total * aceite) / 100)
    const saldo = arred(total - sinal - credito)
    if (saldo < 0) {
      throw new BadRequestError(
        'O crédito de ' +
          brl2(credito) +
          ' é maior que o valor restante depois do sinal — revise as condições.',
      )
    }
    const desvio = aceite !== 80 || termino !== 20 || credito !== 0
    r.set(
      'condicoes',
      JSON.stringify({
        aceite_pct: aceite,
        termino_pct: termino,
        credito: credito,
        sinal_valor: sinal,
        saldo_valor: saldo,
        total: total,
        padrao: { aceite_pct: 80, termino_pct: 20 },
        descricao:
          aceite +
          '% no aceite da proposta (' +
          brl2(sinal) +
          ') e ' +
          termino +
          '% no término da produção, antes da saída das mercadorias (' +
          brl2(saldo) +
          ')',
      }),
    )
    r.set('condicoes_estado', desvio ? 'aguardando_aprovacao' : 'padrao')

    const novas = []
    for (const p of lerPendencias()) {
      if (p && p.codigo !== 'condicoes_aguardando_aprovacao') novas.push(p)
    }
    if (desvio) {
      novas.push({
        codigo: 'condicoes_aguardando_aprovacao',
        rotulo:
          'Condições de pagamento fora do padrão Florus (80% no aceite / 20% no término) — aguardando aprovação de um gestor. Sem aprovação a proposta não envia.',
        bloqueia_envio: true,
        dono: 'Gestor (aprovação de condições)',
      })
    }
    recalcPendencias(novas)

    const res = e.next()
    registrar(
      'alterar_condicoes_proposta',
      'condicoes',
      original.getString('condicoes_estado'),
      desvio ? 'aguardando_aprovacao' : 'padrao',
      'permitido',
      motivo ||
        'Condições alteradas para ' +
          aceite +
          '% no aceite / ' +
          termino +
          '% no término (crédito ' +
          brl2(credito) +
          ')',
    )
    return res
  }

  // ---- aprovar condições (gestor, nunca o autor) ----
  if (acao === 'aprovar_condicoes') {
    if (nivel < HIERARQUIA.gestor) {
      negar(
        'aprovar_condicoes_proposta',
        'Somente gestor ou administrador aprova condições fora do padrão — seu papel é ' +
          (papel || 'sem papel') +
          '.',
        'Negativa de alçada para aprovar condições (exige gestor).',
      )
    }
    if (auth && auth.id === original.getString('vendedor_id')) {
      negar(
        'aprovar_condicoes_proposta',
        'Ninguém aprova a própria alteração de condições — a aprovação precisa vir de outra pessoa com papel de gestor.',
        'Autoaprovação de condições bloqueada (separação de funções).',
      )
    }
    if (original.getString('condicoes_estado') !== 'aguardando_aprovacao') {
      throw new BadRequestError(
        'Esta proposta não tem condições aguardando aprovação (estado atual: ' +
          (original.getString('condicoes_estado') || 'padrao') +
          ').',
      )
    }
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Aprovar condições exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('condicoes_estado', 'aprovada')
    const novas = []
    for (const p of lerPendencias()) {
      if (p && p.codigo !== 'condicoes_aguardando_aprovacao') novas.push(p)
    }
    recalcPendencias(novas)
    const res = e.next()
    registrar(
      'aprovar_condicoes_proposta',
      'condicoes_estado',
      'aguardando_aprovacao',
      'aprovada',
      'permitido',
      motivo,
    )
    return res
  }

  // ---- registrar/atualizar as amostras (correção do champion 30/10) ----
  // As amostras são conteúdo do documento e podem ser registradas enquanto a proposta é
  // rascunho. Depois de revisada, viram parte do que o cliente recebeu: nova versão (T-F3-004).
  if (acao === 'registrar_amostras') {
    if (estadoAntes !== 'rascunho') {
      negar(
        'registrar_amostras_proposta',
        'As amostras de uma proposta revisada não mudam no lugar — gere uma nova versão (T-F3-004) para preservar o que o cliente recebeu.',
        'Tentativa de alterar amostras de proposta já revisada.',
      )
    }
    const lista = []
    try {
      // mesmo caminho do CREATE: campo do registro (vinculado do corpo), decodificado.
      let bruto = r.getString('amostras')
      try {
        bruto = bruto ? JSON.parse(bruto) : []
      } catch (e) {
        bruto = []
      }
      if ((!bruto || !bruto.length) && body.amostras) {
        bruto = body.amostras
        if (typeof bruto === 'string') {
          try {
            bruto = JSON.parse(bruto)
          } catch (e2) {
            bruto = []
          }
        }
      }
      if (!bruto || typeof bruto === 'string' || typeof bruto.length !== 'number') bruto = []
      for (const a of bruto) {
        if (!a || typeof a !== 'object') continue
        lista.push({
          produto_id: String(a.produto_id || ''),
          descricao: String(a.descricao || a.produto || '').trim(),
          lote: String(a.lote || '').trim(),
          validade: String(a.validade || '').trim(),
          aprovada: a.aprovada === true,
        })
      }
    } catch (err) {
      throw new BadRequestError('Lista de amostras inválida.')
    }
    if (lista.length === 0) {
      throw new BadRequestError(
        'Registre ao menos uma amostra — a proposta só é aceita com a indicação das amostras aprovadas (ID · descrição · lote · validade).',
      )
    }
    const semDado = []
    for (const a of lista) {
      const faltando = []
      if (!a.produto_id) faltando.push('ID')
      if (!a.descricao) faltando.push('descrição')
      if (!a.lote) faltando.push('lote')
      if (!a.validade) faltando.push('validade')
      if (faltando.length > 0)
        semDado.push(
          (a.descricao || a.produto_id || 'amostra') + ' (falta ' + faltando.join(', ') + ')',
        )
    }
    r.set('amostras', JSON.stringify(lista))
    // reconstruir pendências de amostra
    const novas = []
    for (const p of lerPendencias()) {
      if (
        p &&
        p.codigo !== 'amostras_nao_registradas' &&
        p.codigo !== 'amostras_incompletas' &&
        p.codigo !== 'amostras_sem_aprovacao'
      )
        novas.push(p)
    }
    if (semDado.length > 0) {
      novas.push({
        codigo: 'amostras_incompletas',
        rotulo:
          'Amostras sem lote/validade ainda — o lote nasce na produção, depois do aceite. Complete quando a amostra for enviada: ' +
          semDado.join(' · '),
        bloqueia_envio: false,
        dono: 'Vendedor (amostras, no aceite)',
      })
    }
    let semAprov = 0
    for (const a of lista) if (!a.aprovada) semAprov++
    if (semAprov > 0) {
      novas.push({
        codigo: 'amostras_sem_aprovacao',
        rotulo:
          'Amostra(s) sem aprovação do cliente registrada (' +
          semAprov +
          ') — o cliente indica no retorno assinado quais aprovou.',
        bloqueia_envio: false,
        dono: 'Cliente (no aceite)',
      })
    }
    recalcPendencias(novas)
    const res = e.next()
    registrar(
      'registrar_amostras_proposta',
      'amostras',
      String(lista.length) + ' amostra(s)',
      lista.length + ' registrada(s)',
      'permitido',
      motivo || 'Registro das amostras enviadas ao cliente (' + lista.length + ')',
    )
    return res
  }

  // ---- revisão do vendedor (RN-3.005 / CA-3-008) ----
  // T-F3-004: a alçada vem da MATRIZ (fail-closed) — decisão do champion 02/11/2026:
  // vendedor DONO da proposta, gestor e admin. Papel sozinho não basta para o vendedor.
  if (acao === 'revisar' || (estadoNovo === 'revisada' && estadoAntes !== 'revisada')) {
    let minimoRevisao = ''
    try {
      const rows = $app.findRecordsByFilter(
        'matriz_alcadas',
        "superficie = 'proposta' && acao = 'revisar_proposta'",
        '',
        1,
        0,
      )
      minimoRevisao = rows.length > 0 ? rows[0].getString('papel_minimo') : ''
    } catch (err) {
      minimoRevisao = ''
    }
    if (!minimoRevisao) {
      negar(
        'revisar_proposta',
        'Ação "revisar_proposta" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
        'Revisão negada: ação ausente da matriz de alçadas.',
      )
    }
    const nivelMinimoRevisao =
      HIERARQUIA[minimoRevisao] !== undefined ? HIERARQUIA[minimoRevisao] : 99
    if (nivel < nivelMinimoRevisao) {
      negar(
        'revisar_proposta',
        'Seu papel (' +
          (papel || 'sem papel') +
          ') não revisa proposta — exige ' +
          minimoRevisao +
          '.',
        'Revisão negada por alçada (exige ' + minimoRevisao + ').',
      )
    }
    if (nivel < HIERARQUIA.gestor && original.getString('vendedor_id') !== (auth ? auth.id : '')) {
      negar(
        'revisar_proposta',
        'Você só revisa as suas próprias propostas — esta é de outro vendedor.',
        'Revisão negada: proposta de outro vendedor.',
      )
    }
    if (estadoAntes !== 'rascunho') {
      negar(
        'revisar_proposta',
        'Só uma proposta em rascunho é revisada (estado atual: ' + (estadoAntes || '—') + ').',
        'Tentativa de revisar proposta fora do estado rascunho.',
      )
    }
    let bloq = []
    try {
      bloq = JSON.parse(original.getString('pendencias_envio') || '[]')
    } catch (err) {
      bloq = []
    }
    if (bloq.length > 0) {
      negar(
        'revisar_proposta',
        'A proposta tem pendências que bloqueiam o envio: ' +
          bloq.join(', ') +
          ' — resolva antes de marcar como revisada (CA-3-010).',
        'Revisão negada por pendências bloqueantes: ' + bloq.join(', '),
      )
    }
    r.set('estado', 'revisada')
    r.set('revisado_por', auth ? auth.get('name') || auth.get('email') || '' : '')
    r.set('revisado_em', new Date().toISOString())
    const res = e.next()
    registrar(
      'revisar_proposta',
      'estado',
      'rascunho',
      'revisada',
      'permitido',
      motivo || 'Revisão do vendedor concluída',
    )
    return res
  }

  // ---- envio: bloqueado nesta etapa (nasce na SPEC-3-004) ----
  if (estadoNovo === 'enviada' && estadoAntes !== 'enviada') {
    if (estadoAntes !== 'revisada') {
      negar(
        'enviar_proposta',
        'Proposta em rascunho NUNCA envia: a revisão do vendedor é obrigatória antes (RN-3.005 / CA-3-008).',
        'Tentativa de enviar proposta sem revisão — negada.',
      )
    }
    negar(
      'enviar_proposta',
      'A proposta ' +
        original.getString('proposta_id') +
        ' está PRONTA PARA ENVIO (revisada). O envio com registro de destinatário, auditoria e recuperação entra na próxima etapa (SPEC-3-004) — ainda não está ativo.',
      'Tentativa de envio antes da entrega da SPEC-3-004 — negada com o estado preservado.',
    )
  }

  if (estadoNovo !== estadoAntes && estadoNovo !== 'substituida') {
    negar(
      'alterar_estado_proposta',
      'Transição de estado não prevista nesta etapa: ' + estadoAntes + ' → ' + estadoNovo + '.',
      'Transição de estado inválida negada.',
    )
  }

  return e.next()
}, 'propostas')
// =============================== DELETE (retenção) ===============================
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'propostas') return e.next()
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
    ev.set('campo', 'estado')
    ev.set('antes', e.record.getString('estado'))
    ev.set('depois', '')
    ev.set('motivo', 'Tentativa de exclusão de proposta (retenção).')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('propostas: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Propostas não podem ser excluídas (retenção) — a versão anterior é preservada como histórico (padrão Fases 1–2).',
  )
}, 'propostas')
