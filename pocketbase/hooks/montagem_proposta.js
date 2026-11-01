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
  const desvioCondicoes =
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

  const linhas = []
  const totais = { formulacao: 0, anvisa: 0, servicos: 0, total: 0 }
  for (const it of itensPedido) {
    const pid = String(it.produto_id || '')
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
  if (amostras.length === 0) {
    pend(
      'amostras_nao_registradas',
      'Nenhuma amostra aprovada registrada — a proposta só é aceita pela Florus com a indicação das amostras aprovadas pelo cliente (ID · descrição · lote · validade). Registre as amostras enviadas.',
      true,
      'Vendedor (amostras)',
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
        'Complete as amostras — o cliente precisa dos quatro dados para aprovar (ID, descrição, lote e validade): ' +
          incompletas.join(' · '),
        true,
        'Vendedor (amostras)',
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
  r.set('estado', 'rascunho') // RN-3.005 — nasce rascunho, sempre
  r.set('versao', 1)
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

  // LIÇÃO T-F1-009: e.next() PRIMEIRO cria o registro; auditoria depois (sem evento órfão)
  const res = e.next()
  registrar(
    'montar_proposta',
    'estado',
    '',
    'rascunho v1 · ' + propostaId,
    'permitido',
    motivo || 'Montagem da proposta a partir do pedido ' + pedidoId,
  )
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

  // ---- snapshot imutável: o documento congelado não é editado no lugar (RN-3.006 → T-F3-004) --
  // ACHADO REAL (30/10): este bloco ficava ANTES das ações e barrava `registrar_amostras`, que
  // legitimamente altera o campo do snapshot enquanto a proposta é rascunho. Cada ação tem a
  // sua própria checagem de estado; aqui só as alterações NÃO declaradas são negadas.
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
      'O documento congelado da proposta não é editado no lugar — alteração de conteúdo gera NOVA versão, com trilha (RN-3.006, entregue na T-F3-004).',
      'Tentativa de editar snapshot da proposta (blocos/produtos/totais) — negada.',
    )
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
          'Complete as amostras — o cliente precisa dos quatro dados para aprovar (ID, descrição, lote e validade): ' +
          semDado.join(' · '),
        bloqueia_envio: true,
        dono: 'Vendedor (amostras)',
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
  if (acao === 'revisar' || (estadoNovo === 'revisada' && estadoAntes !== 'revisada')) {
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
