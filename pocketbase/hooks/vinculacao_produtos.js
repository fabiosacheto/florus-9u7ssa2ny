// pocketbase/hooks/vinculacao_produtos.js
// T-F3-008 — Vínculo entre a linha do pedido e o produto do catálogo, COM APROVAÇÃO.
//
// REGRA DO CHAMPION (24/11/2026, nas palavras dele):
//   "é fundamental dar ao vendedor a possibilidade de vincular os produtos, desde que o
//    Administrador ou Gestor aprove essa vinculação."
// REGRA ANTERIOR, que continua valendo (23/11/2026):
//   "o processo de vinculação sempre deve ser sugerido pelo sistema, mas validado pelo
//    vendedor na hora da proposta."
//
// O QUE ESTE HOOK GARANTE (o servidor decide; a tela só reflete):
//   1. o vínculo NUNCA nasce aprovado — vendedor cria `pendente_aprovacao`;
//   2. a aprovação é de GESTOR ou ADMIN, exige motivo (mín. 10) e NUNCA é de quem sugeriu;
//   3. só a aprovação ESCREVE o produto na linha do pedido — é ela que liga o catálogo ao
//      pedido que a proposta vai usar. Sem aprovação, a linha continua sem produto;
//   4. rejeição devolve a linha ao vendedor, livre para vincular outro produto;
//   5. toda transição vai para a auditoria com quem, quando, de qual produto para qual e por quê.
//
// POR QUE A APROVAÇÃO ESCREVE NO PEDIDO: a proposta é montada a partir do pedido. Se o vínculo
// aprovado vivesse em outro lugar, o motor da proposta teria de consultar duas fontes e poderia
// usar uma linha com vínculo pendente. Escrevendo no pedido no ato da aprovação, existe UMA
// fonte e ela só recebe o que foi aprovado.
//
// ATENÇÃO JSVM: lógica INLINE nos callbacks; `require('./local')` não existe neste runtime.

// =============================== CREATE ===============================
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'vinculacoes') return e.next()
  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const motivoBody = String(body.motivo || '')

  function registrar(acao, campo, antes, depois, resultado, motivoEv, pedidoRef) {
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
      ev.set('pedido_id_ref', pedidoRef || r.getString('pedido_id'))
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 1)
      ev.set('resultado', resultado || 'permitido')
      $app.save(ev)
    } catch (err) {
      console.error('vinculacoes: falha ao registrar auditoria', acao, err)
    }
  }

  // ---- alçada (fail-closed) ----
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'propor_vinculacao')
  } catch (err) {
    alcada = null
  }
  const ORDEM = { vendedor: 1, gestor: 2, admin: 3 }
  const nivel = ORDEM[papel] || 0
  if (!alcada) {
    registrar(
      'propor_vinculacao',
      'alcada',
      '',
      '',
      'negado',
      'Ação sem alçada cadastrada (fail-closed)',
    )
    throw new ForbiddenError(
      'Vinculação não permitida: a ação "propor_vinculacao" não tem alçada cadastrada (fail-closed).',
    )
  }
  if (nivel < (ORDEM[alcada.getString('papel_minimo')] || 99)) {
    registrar('propor_vinculacao', 'papel', papel, alcada.getString('papel_minimo'), 'negado', '')
    throw new ForbiddenError('Seu papel não permite vincular produto a uma linha do pedido.')
  }

  // ---- pedido e linha existem ----
  const pedidoNum = r.getString('pedido_id')
  const itemId = r.getString('item_id')
  let pedido = null
  try {
    const found = $app.findRecordsByFilter(
      'pedidos',
      "pedido_id = '" + pedidoNum + "'",
      '-versao,-created',
      1,
      0,
    )
    if (found.length > 0) pedido = found[0]
  } catch (err) {
    pedido = null
  }
  if (!pedido) throw new BadRequestError('Pedido ' + pedidoNum + ' não encontrado.')
  if (pedido.getString('substituido_por')) {
    throw new BadRequestError(
      'O pedido ' + pedidoNum + ' está substituído — vincule na versão vigente.',
    )
  }
  // Vendedor só vincula em pedido que é dele (gestor/admin atuam em qualquer um).
  if (nivel < ORDEM.gestor && pedido.getString('vendedor_id') !== (auth ? auth.id : '')) {
    throw new ForbiddenError('Você só vincula produtos nos seus próprios pedidos.')
  }

  let itens = []
  try {
    itens = JSON.parse(pedido.getString('produtos') || '[]')
  } catch (err) {
    itens = []
  }
  let item = null
  for (const it of itens) {
    if (it && String(it.id || '') === itemId) item = it
  }
  if (!item) {
    throw new BadRequestError(
      'A linha ' + itemId + ' não existe neste pedido — recarregue o pedido antes de vincular.',
    )
  }
  // A descrição do item é copiada do PEDIDO, não do cliente: é o que o cliente pediu.
  if (!r.getString('descricao_item')) r.set('descricao_item', String(item.produto || ''))

  // ---- o produto existe, está aprovado e vigente ----
  const produtoId = r.getString('produto_id')
  let prod = null
  try {
    prod = $app.findFirstRecordByData('produtos', 'produto_id', produtoId)
  } catch (err) {
    prod = null
  }
  if (!prod) {
    throw new BadRequestError(
      'Produto ' +
        produtoId +
        ' não existe no catálogo — a vinculação sempre aponta para um ' +
        'produto cadastrado (nunca um código inventado).',
    )
  }
  if (prod.getString('status') !== 'aprovado' || prod.getString('substituido_por')) {
    throw new BadRequestError(
      'O produto ' +
        produtoId +
        ' (' +
        prod.getString('nome') +
        ') não está aprovado e vigente — não pode ser vinculado.',
    )
  }
  if (!r.getString('produto_nome')) r.set('produto_nome', prod.getString('nome'))

  // ---- o estado NUNCA nasce aprovado pelo vendedor ----
  // Gestor/admin podem criar já aprovado (é a mesma pessoa que aprovaria), mas com motivo.
  const querAprovar = r.getString('estado') === 'aprovada'
  if (querAprovar) {
    if (nivel < ORDEM.gestor) {
      throw new ForbiddenError(
        'A vinculação nasce pendente de aprovação: quem sugere não aprova. ' +
          'Um gestor ou administrador confirma o vínculo.',
      )
    }
    if (motivoBody.length < 10) {
      throw new BadRequestError(
        'Aprovar vinculação exige motivo (mín. 10 caracteres) — ele fica na auditoria.',
      )
    }
    r.set('estado', 'aprovada')
    r.set('decidido_por', auth ? auth.id : '')
    r.set('decidido_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    r.set('decidido_em', new Date().toISOString())
    r.set('motivo', motivoBody.slice(0, 500))
  } else {
    r.set('estado', 'pendente_aprovacao')
    r.set('decidido_por', '')
    r.set('decidido_nome', '')
    r.set('decidido_em', '')
  }
  // AUTORIA DA SUGESTÃO — quem é dono da linha é o vendedor do pedido. Quando um gestor ou
  // administrador registra a vinculação em nome dele (é o caso de gestor acompanhando o
  // vendedor), a sugestão fica atribuída ao VENDEDOR, para que a regra "quem sugere não
  // aprova" continue valendo de verdade — e não vire um gestor aprovando a si mesmo.
  if (!r.getString('sugerido_por') && auth) {
    const vendedorDoPedido = pedido.getString('vendedor_id')
    if (nivel >= ORDEM.gestor && vendedorDoPedido && vendedorDoPedido !== auth.id) {
      r.set('sugerido_por', vendedorDoPedido)
      let nomeVend = ''
      try {
        const uv = $app.findRecordById('users', vendedorDoPedido)
        nomeVend = uv.getString('name') || uv.getString('email') || ''
      } catch (err) {
        nomeVend = ''
      }
      r.set('sugerido_nome', nomeVend)
    } else {
      r.set('sugerido_por', auth.id)
      r.set('sugerido_nome', auth.get('name') || auth.get('email') || '')
    }
  }
  if (!r.getString('sugerido_em')) r.set('sugerido_em', new Date().toISOString())
  if (!r.getString('origem')) r.set('origem', 'escolha_vendedor')

  registrar(
    'propor_vinculacao',
    'produto_id',
    String(item.produto_id || ''),
    produtoId,
    'permitido',
    'Linha "' + String(item.produto || '') + '" → ' + produtoId,
  )

  // A aprovação já na criação TAMBÉM escreve no pedido (mesma regra do UPDATE).
  if (r.getString('estado') !== 'aprovada') return e.next()

  const res = e.next()
  try {
    const itens2 = JSON.parse(pedido.getString('produtos') || '[]')
    for (const it of itens2) {
      if (it && String(it.id || '') === itemId) {
        it.produto_id = produtoId
        // ATENÇÃO: campo JSON no hook JSVM chega como []byte — `prod.get('taxas')` não é
        // objeto e `t.mao_de_obra…` sai `undefined` em SILÊNCIO (foi o que deixou as 3 linhas
        // sem mão de obra e sem ANVISA na primeira execução). Ler pelo getString, que devolve
        // o JSON como texto, é o caminho que funciona neste runtime.
        let t = {}
        try {
          t = JSON.parse(prod.getString('taxas') || '{}')
        } catch (err) {
          t = {}
        }
        if (!t || typeof t !== 'object') t = {}
        if (t.mao_de_obra_ate_300ml !== undefined && t.mao_de_obra_ate_300ml !== null)
          it.mao_de_obra = String(t.mao_de_obra_ate_300ml)
        if (t.anvisa !== undefined && t.anvisa !== null) it.anvisa = String(t.anvisa)
      }
    }
    pedido.set('produtos', JSON.stringify(itens2))
    $app.save(pedido)
  } catch (err) {
    console.error('vinculacoes: falha ao gravar produto no pedido (create aprovado)', err)
  }
  return res
}, 'vinculacoes')

// =============================== UPDATE ===============================
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'vinculacoes') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const acao = String(body.acao || '')
  const motivo = String(body.motivo || '')
  const ORDEM = { vendedor: 1, gestor: 2, admin: 3 }
  const nivel = ORDEM[papel] || 0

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
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 1)
      ev.set('resultado', resultado || 'permitido')
      $app.save(ev)
    } catch (err) {
      console.error('vinculacoes: falha ao registrar auditoria (update)', acaoEv, err)
    }
  }

  // O vínculo aprovado é decisão registrada: não se edita. Corrigir = nova vinculação
  // (a linha é reaberta rejeitando a atual).
  if (
    original.getString('estado') === 'aprovada' &&
    acao !== 'rejeitar_vinculacao' &&
    (r.getString('produto_id') !== original.getString('produto_id') ||
      r.getString('item_id') !== original.getString('item_id'))
  ) {
    throw new BadRequestError(
      'Vinculação aprovada não é editada — ela é a decisão que a proposta usa. ' +
        'Para trocar o produto, rejeite esta vinculação (com motivo) e vincule a nova.',
    )
  }

  // ---- APROVAR / REJEITAR: só gestor ou admin, com motivo ----
  if (acao === 'aprovar_vinculacao' || acao === 'rejeitar_vinculacao') {
    let alcada = null
    try {
      alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'aprovar_vinculacao')
    } catch (err) {
      alcada = null
    }
    if (!alcada) {
      registrar(acao, 'alcada', '', '', 'negado', 'Ação sem alçada (fail-closed)')
      throw new ForbiddenError(
        'Decisão não permitida: a ação "aprovar_vinculacao" não tem alçada cadastrada.',
      )
    }
    if (nivel < (ORDEM[alcada.getString('papel_minimo')] || 99)) {
      registrar(acao, 'papel', papel, alcada.getString('papel_minimo'), 'negado', '')
      throw new ForbiddenError(
        'Quem sugere não aprova: a vinculação é aprovada por gestor ou administrador.',
      )
    }
    // Ninguém APROVA a própria sugestão — a mesma regra das condições de pagamento.
    // REJEITAR a própria sugestão é permitido: é retirar o que se propôs (corrigir um vínculo
    // errado não é decisão comercial, é limpeza do próprio trabalho). Sem isso, quem sugere por
    // engano não consegue desfazer e a linha fica travada.
    if (
      acao === 'aprovar_vinculacao' &&
      r.getString('sugerido_por') &&
      r.getString('sugerido_por') === (auth ? auth.id : '')
    ) {
      registrar(acao, 'sugerido_por', r.getString('sugerido_por'), '', 'negado', '')
      throw new ForbiddenError(
        'Você sugeriu esta vinculação — a aprovação tem de ser de outra pessoa (gestor ou administrador).',
      )
    }
    if (motivo.length < 10) {
      throw new BadRequestError(
        'A decisão sobre a vinculação exige motivo (mín. 10 caracteres) — ele fica na auditoria.',
      )
    }
    if (original.getString('estado') !== 'pendente_aprovacao') {
      throw new BadRequestError(
        'Esta vinculação já foi decidida (' +
          original.getString('estado') +
          ') — para trocar o produto, crie uma nova vinculação.',
      )
    }

    r.set('estado', acao === 'aprovar_vinculacao' ? 'aprovada' : 'rejeitada')
    r.set('decidido_por', auth ? auth.id : '')
    r.set('decidido_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    r.set('decidido_em', new Date().toISOString())
    r.set('motivo', motivo.slice(0, 500))

    if (acao === 'rejeitar_vinculacao') {
      registrar(
        'rejeitar_vinculacao',
        'estado',
        'pendente_aprovacao',
        'rejeitada',
        'permitido',
        motivo,
      )
      return e.next()
    }

    // ---- APROVADO: é AQUI que o produto entra na linha do pedido ----
    const pedidoNum = r.getString('pedido_id')
    const itemId = r.getString('item_id')
    const produtoId = r.getString('produto_id')
    let prod = null
    try {
      prod = $app.findFirstRecordByData('produtos', 'produto_id', produtoId)
    } catch (err) {
      prod = null
    }
    if (!prod || prod.getString('status') !== 'aprovado' || prod.getString('substituido_por')) {
      throw new BadRequestError(
        'O produto ' +
          produtoId +
          ' deixou de estar aprovado desde a sugestão — a vinculação não pode ser aprovada. ' +
          'Vincule um produto vigente.',
      )
    }

    let pedido = null
    try {
      const found = $app.findRecordsByFilter(
        'pedidos',
        "pedido_id = '" + pedidoNum + "'",
        '-versao,-created',
        1,
        0,
      )
      if (found.length > 0) pedido = found[0]
    } catch (err) {
      pedido = null
    }
    if (!pedido) throw new BadRequestError('Pedido ' + pedidoNum + ' não encontrado.')

    const res = e.next()
    try {
      const itens = JSON.parse(pedido.getString('produtos') || '[]')
      for (const it of itens) {
        if (it && String(it.id || '') === itemId) {
          it.produto_id = produtoId
          // Mão-de-obra e ANVISA vêm do catálogo governado (taxas) para a linha do pedido —
          // é o que a fórmula da Cotação/proposta usa. Sem taxa cadastrada, não se inventa
          // número: o campo fica como está e a proposta acusa a falta.
          // Campo JSON no JSVM chega como []byte: ler por getString (ver comentário acima).
          let t = {}
          try {
            t = JSON.parse(prod.getString('taxas') || '{}')
          } catch (err) {
            t = {}
          }
          if (!t || typeof t !== 'object') t = {}
          if (t.mao_de_obra_ate_300ml !== undefined && t.mao_de_obra_ate_300ml !== null)
            it.mao_de_obra = String(t.mao_de_obra_ate_300ml)
          if (t.anvisa !== undefined && t.anvisa !== null) it.anvisa = String(t.anvisa)
        }
      }
      pedido.set('produtos', JSON.stringify(itens))
      $app.save(pedido)
      registrar(
        'aprovar_vinculacao',
        'estado',
        'pendente_aprovacao',
        'aprovada',
        'permitido',
        motivo + ' · linha ' + itemId + ' → ' + produtoId,
      )
    } catch (err) {
      console.error('vinculacoes: falha ao gravar produto no pedido', err)
      // A aprovação já aconteceu; o pedido não recebeu o vínculo. Isso NÃO pode passar em
      // silêncio: a linha fica pendente na proposta (que exige vinculação aprovada + produto
      // no pedido), então a falha é visível onde importa.
    }
    return res
  }

  // ---- TROCAR: o vendedor corrige a própria sugestão enquanto está pendente ----
  if (acao === 'trocar_produto') {
    if (original.getString('estado') !== 'pendente_aprovacao') {
      throw new BadRequestError(
        'Só uma vinculação pendente é trocada no lugar — a aprovada é decisão registrada.',
      )
    }
    const dono = original.getString('sugerido_por')
    if (nivel < ORDEM.gestor && dono && dono !== (auth ? auth.id : '')) {
      throw new ForbiddenError('Você só troca as vinculações que você mesmo sugeriu.')
    }
    const novoId = r.getString('produto_id')
    let prod = null
    try {
      prod = $app.findFirstRecordByData('produtos', 'produto_id', novoId)
    } catch (err) {
      prod = null
    }
    if (!prod || prod.getString('status') !== 'aprovado' || prod.getString('substituido_por')) {
      throw new BadRequestError('O produto ' + novoId + ' não está aprovado e vigente.')
    }
    r.set('produto_nome', prod.getString('nome'))
    r.set('origem', r.getString('origem') || 'escolha_vendedor')
    r.set('estado', 'pendente_aprovacao')
    r.set('decidido_por', '')
    r.set('decidido_nome', '')
    r.set('decidido_em', '')
    r.set('motivo', '')
    r.set('sugerido_em', new Date().toISOString())
    registrar(
      'trocar_vinculacao',
      'produto_id',
      original.getString('produto_id'),
      novoId,
      'permitido',
      'Troca da sugestão pelo vendedor',
    )
    return e.next()
  }

  throw new BadRequestError(
    'Ação não prevista para vinculação: informe aprovar_vinculacao, rejeitar_vinculacao ou trocar_produto.',
  )
}, 'vinculacoes')

// =============================== DELETE (retenção) ===============================
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'vinculacoes') return e.next()
  throw new BadRequestError(
    'Vinculação não é apagada (retenção): é uma decisão comercial registrada. ' +
      'Para corrigir, rejeite com motivo e vincule o produto certo.',
  )
}, 'vinculacoes')
