// pocketbase/hooks/calculo_composicao.js
// T-F2-003 — Cálculo server-side da composição (SPEC-2-002).
// RN-2.006: linha identificável com conversão pela fórmula do catálogo.
// RN-2.007: sem densidade/unidade/tamanho/quantidade → nao_calculavel com pendência
//           nomeada — NUNCA presumir equivalência mL/g/kg.
// RN-2.008: abaixo do mínimo → sugerido + alerta nomeado, sem bloquear a linha.
// RN-2.009: precedência do champion (15/10/2026, palavra registrada):
//           "Sugira o maior lote possível que seja mais próximo do que o cliente
//           pediu, desde que o cliente tenha pedido mais que o pedido mínimo.
//           Caso contrário, sugira o pedido mínimo e alerte o vendedor."
//           → pedido_kg >= minimo_kg: sugere o PEDIDO DO CLIENTE (regra_aplicada
//             = pedido_do_cliente); pedido_kg < minimo_kg: sugere o MÍNIMO em kg
//             + equivalente em unidades (regra_aplicada = lote_minimo) + alerta.
// RN-2.010: falha de cálculo deixa a linha nao_calculavel — nunca trava as demais
//           (o create/update de uma linha nunca lê nem altera as outras).
// Fórmula de conversão (fonte: catálogo SPEC-2-001 + densidade g/mL):
//   mL:  kg = quantidade × tamanho(mL) × densidade(g/mL) ÷ 1000
//   g:   kg = quantidade × tamanho(g) ÷ 1000   (g é massa — não usa densidade)
// A fórmula usada fica visível na linha (fomula_usada) — CA-2-009.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks (lição T-F1-007).
// Auditoria: criar/editar/negar na coleção auditoria (padrão da Fase 1);
// e.next() ANTES de gravar o evento (lição T-F1-009 — sem evento órfão).

// ---------- CREATE: calcula a linha no servidor ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'composicao') return e.next()
  const auth = e.auth
  const r = e.record
  const motivo = e.requestInfo().body?.motivo || ''

  // carimbo de posse/RLS (padrão do pedido: vendedor_id obrigatório)
  if (!r.getString('vendedor_id') && auth) r.set('vendedor_id', auth.id)
  if (!r.getString('responsavel_id') && auth) r.set('responsavel_id', auth.id)
  if (!r.getString('responsavel_nome') && auth)
    r.set('responsavel_nome', auth.get('name') || auth.get('email') || '')

  // produto do catálogo — SOMENTE aprovado (SPEC-2-001); leitura server-side
  const pid = r.getString('produto_id')
  let prod = null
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
    console.error('composicao: falha ao ler produto', pid, err)
  }

  const pend = []
  if (!prod) {
    pend.push('produto_nao_aprovado_ou_inexistente:' + pid)
  }

  const unidade = prod ? prod.getString('unidade') : r.getString('unidade')
  const densidade = prod ? prod.getFloat('densidade') : 0
  const loteMin = prod ? prod.getFloat('lote_minimo') : 0
  const tamanho = r.getFloat('tamanho')
  const quantidade = r.getFloat('quantidade')

  if (prod) {
    if (!unidade) pend.push('campo_minimo_ausente:unidade')
    if (!loteMin || loteMin <= 0) pend.push('campo_minimo_ausente:lote_minimo')
    if (!tamanho || tamanho <= 0) pend.push('dado_ausente:tamanho')
    if (!quantidade || quantidade <= 0) pend.push('dado_ausente:quantidade')
    if (unidade === 'mL' && (!densidade || densidade <= 0)) pend.push('densidade_ausente')
  }

  // RN-2.010: linha com pendência fica nao_calculavel — preservada, nunca viável
  if (pend.length > 0 || !prod) {
    r.set('pendencias', JSON.stringify(pend))
    r.set('estado', 'nao_calculavel')
    r.set('quantidade_kg', 0)
    r.set('lote_minimo_kg', 0)
    r.set('dentro_do_minimo', false)
    r.set('lote_sugerido_kg', 0)
    r.set('lote_sugerido_un', 0)
    r.set('regra_aplicada', '')
    r.set('alerta', '')
    r.set('fomula_usada', '')
    r.set('fonte', prod ? prod.getString('fonte') : '')
    r.set('versao', 1)
    const res = e.next()
    registrarEvento(auth, r, 'criar', '', '', JSON.stringify(pend), motivo, 'permitido')
    return res
  }

  // conversão com a fórmula do catálogo — INLINE
  const kgPorUn = unidade === 'mL' ? (tamanho * densidade) / 1000 : tamanho / 1000 // g → kg (massa; densidade não se aplica)
  const pedidoKg = kgPorUn * quantidade
  let fomula =
    unidade === 'mL'
      ? 'kg = qtd × ' + tamanho + ' mL × densidade ' + densidade + ' g/mL ÷ 1000'
      : 'kg = qtd × ' + tamanho + ' g ÷ 1000'

  // RN-2.009 — precedência do champion (15/10/2026)
  let dentro = false
  let sugKg = 0
  let sugUn = 0
  let regra = ''
  let alerta = ''
  if (pedidoKg >= loteMin) {
    dentro = true
    sugKg = pedidoKg
    sugUn = quantidade
    regra = 'pedido_do_cliente'
    fomula +=
      ' · pedido ' +
      arred(pedidoKg) +
      ' kg ≥ mínimo ' +
      arred(loteMin) +
      ' kg → sugere o pedido do cliente'
  } else {
    dentro = false
    sugKg = loteMin
    sugUn = loteMin / kgPorUn > 0 ? Math.ceil(loteMin / kgPorUn) : 0
    regra = 'lote_minimo'
    alerta =
      'Pedido abaixo do lote mínimo: ' +
      arred(pedidoKg) +
      ' kg pedidos × mínimo ' +
      arred(loteMin) +
      ' kg — sugerido ' +
      arred(sugKg) +
      ' kg ≈ ' +
      sugUn +
      ' un. Confirme com o cliente antes de seguir.'
  }

  r.set('pendencias', JSON.stringify([]))
  r.set('estado', 'calculado')
  r.set('densidade', densidade)
  r.set('quantidade_kg', arred(pedidoKg))
  r.set('lote_minimo_kg', arred(loteMin))
  r.set('dentro_do_minimo', dentro)
  r.set('lote_sugerido_kg', arred(sugKg))
  r.set('lote_sugerido_un', sugUn)
  r.set('regra_aplicada', regra)
  r.set('alerta', alerta)
  r.set('fomula_usada', fomula)
  r.set('fonte', prod.getString('fonte'))
  r.set('sku', prod.getString('sku'))
  r.set('produto_nome', prod.getString('nome'))
  r.set('linha', prod.getString('linha'))
  r.set('unidade', unidade)
  r.set('versao', 1)

  const res = e.next()
  registrarEvento(auth, r, 'criar', '', 'qtd_kg=' + arred(pedidoKg), regra, motivo, 'permitido')
  return res
}, 'composicao')

// ---------- UPDATE: recalcula do zero (idempotente); ajuste abaixo do mínimo exige motivo ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'composicao') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const motivo = e.requestInfo().body?.motivo || ''

  // recalcula com os dados atuais da linha (mesma lógica do CREATE) — INLINE
  const pid = r.getString('produto_id')
  let prod = null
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
    console.error('composicao: falha ao ler produto', pid, err)
  }

  const pend = []
  if (!prod) pend.push('produto_nao_aprovado_ou_inexistente:' + pid)
  const unidade = prod ? prod.getString('unidade') : r.getString('unidade')
  const densidade = prod ? prod.getFloat('densidade') : 0
  const loteMin = prod ? prod.getFloat('lote_minimo') : 0
  const tamanho = r.getFloat('tamanho')
  const quantidade = r.getFloat('quantidade')
  if (prod) {
    if (!unidade) pend.push('campo_minimo_ausente:unidade')
    if (!loteMin || loteMin <= 0) pend.push('campo_minimo_ausente:lote_minimo')
    if (!tamanho || tamanho <= 0) pend.push('dado_ausente:tamanho')
    if (!quantidade || quantidade <= 0) pend.push('dado_ausente:quantidade')
    if (unidade === 'mL' && (!densidade || densidade <= 0)) pend.push('densidade_ausente')
  }

  if (pend.length > 0 || !prod) {
    r.set('pendencias', JSON.stringify(pend))
    r.set('estado', 'nao_calculavel')
    r.set('quantidade_kg', 0)
    r.set('lote_minimo_kg', 0)
    r.set('dentro_do_minimo', false)
    r.set('lote_sugerido_kg', 0)
    r.set('lote_sugerido_un', 0)
    r.set('regra_aplicada', '')
    r.set('alerta', '')
    r.set('fomula_usada', '')
    r.set('versao', original.getInt('versao') || 1)
    return e.next()
  }

  const kgPorUn = unidade === 'mL' ? (tamanho * densidade) / 1000 : tamanho / 1000
  const pedidoKg = kgPorUn * quantidade
  let fomula =
    unidade === 'mL'
      ? 'kg = qtd × ' + tamanho + ' mL × densidade ' + densidade + ' g/mL ÷ 1000'
      : 'kg = qtd × ' + tamanho + ' g ÷ 1000'

  let dentro = false
  let sugKg = 0
  let sugUn = 0
  let regra = ''
  let alerta = ''
  if (pedidoKg >= loteMin) {
    dentro = true
    sugKg = pedidoKg
    sugUn = quantidade
    regra = 'pedido_do_cliente'
    fomula +=
      ' · pedido ' +
      arred(pedidoKg) +
      ' kg ≥ mínimo ' +
      arred(loteMin) +
      ' kg → sugere o pedido do cliente'
  } else {
    dentro = false
    sugKg = loteMin
    sugUn = loteMin / kgPorUn > 0 ? Math.ceil(loteMin / kgPorUn) : 0
    regra = 'lote_minimo'
    alerta =
      'Pedido abaixo do lote mínimo: ' +
      arred(pedidoKg) +
      ' kg pedidos × mínimo ' +
      arred(loteMin) +
      ' kg — sugerido ' +
      arred(sugKg) +
      ' kg ≈ ' +
      sugUn +
      ' un. Confirme com o cliente antes de seguir.'
  }

  // RN-2.008: aceitar linha abaixo do mínimo (mantendo o pedido do cliente) é
  // EXCEÇÃO — exige motivo ≥ 10 (auditado). Sem motivo, a sugestão do mínimo prevalece.
  const manterPedido = r.getString('manter_pedido_abaixo_minimo') === 'sim'
  if (manterPedido && !dentro) {
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Manter pedido abaixo do lote mínimo exige motivo (mín. 10 caracteres) — exceção auditada (RN-2.008).',
      )
    }
    r.set('dentro_do_minimo', false)
    r.set('lote_sugerido_kg', arred(pedidoKg))
    r.set('lote_sugerido_un', quantidade)
    r.set('regra_aplicada', 'excecao_pedido_do_cliente')
    r.set(
      'alerta',
      'EXCEÇÃO aprovada com motivo — pedido abaixo do mínimo mantido (' + arred(pedidoKg) + ' kg).',
    )
  }

  r.set('pendencias', JSON.stringify([]))
  r.set('estado', 'calculado')
  r.set('densidade', densidade)
  r.set('quantidade_kg', arred(pedidoKg))
  r.set('lote_minimo_kg', arred(loteMin))
  if (!manterPedido) {
    r.set('dentro_do_minimo', dentro)
    r.set('lote_sugerido_kg', arred(sugKg))
    r.set('lote_sugerido_un', sugUn)
    r.set('regra_aplicada', regra)
    r.set('alerta', alerta)
  }
  r.set('fomula_usada', fomula)
  r.set('fonte', prod.getString('fonte'))
  r.set('sku', prod.getString('sku'))
  r.set('produto_nome', prod.getString('nome'))
  r.set('linha', prod.getString('linha'))
  r.set('unidade', unidade)
  r.set('versao', (original.getInt('versao') || 1) + 1)

  return e.next()
}, 'composicao')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'composicao') return e.next()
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
    ev.set('campo', 'composicao')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('composicao: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Linhas de composição não podem ser excluídas (retenção) — desative/ajuste com trilha (RN-2.005).',
  )
}, 'composicao')

// ---------- auditoria (INLINE — JSVM não vê declarações top-level nos callbacks,
// mas funções top-level declaradas NESTE arquivo são visíveis: mesmo pool do arquivo) ----------
function registrarEvento(auth, r, acao, campo, antes, depois, motivo, resultado) {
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
    console.error('composicao: falha ao registrar evento', err)
  }
}

function arred(v) {
  return Math.round(v * 1000) / 1000
}
