// pocketbase/hooks/calculo_composicao.js
// T-F2-003 — Cálculo server-side da composição (SPEC-2-002).
// RN-2.006: linha identificável com conversão pela fórmula do catálogo.
// RN-2.007: sem densidade/unidade/tamanho/quantidade → nao_calculavel com pendência
//           nomeada — NUNCA presumir equivalência mL/g/kg.
// RN-2.008: abaixo do mínimo → sugerido + alerta nomeado, sem bloquear a linha;
//           manter o pedido do cliente abaixo do mínimo é EXCEÇÃO com motivo ≥ 10.
// RN-2.009: precedência do champion (15/10/2026, palavra registrada):
//           "Sugira o maior lote possível que seja mais próximo do que o cliente
//           pediu, desde que o cliente tenha pedido mais que o pedido mínimo.
//           Caso contrário, sugira o pedido mínimo e alerte o vendedor."
//           → pedido_kg >= minimo_kg: sugere o PEDIDO DO CLIENTE (regra_aplicada
//             = pedido_do_cliente); pedido_kg < minimo_kg: sugere o MÍNIMO em kg
//             + equivalente em unidades (regra_aplicada = lote_minimo) + alerta.
// RN-2.010: falha de cálculo deixa a linha nao_calculavel — nunca trava as demais
//           (o create/update de uma linha nunca lê nem altera as outras).
// Fórmula de conversão — EMENDA DO CHAMPION (15/10/2026, 07:01): "Não precisa de
// densidade. Em termos de valor para cálculo, considere g e mL iguais."
//   kg = quantidade × tamanho ÷ 1000   (mL e g tratados como equivalentes: 1 mL = 1 g)
// A densidade NÃO é mais lida nem exigida; a fórmula usada fica visível na linha
// (fomula_usada) — CA-2-009. Nunca presumir equivalência além desta (RN-2.007 mantida
// para unidades fora de mL/g).
// ATENÇÃO JSVM: TODA a lógica INLINE nos callbacks — declarações top-level
// (funções/constantes) NÃO são visíveis dentro dos callbacks (QA v0.0.122 pegou).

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

  function arred(v) {
    return Math.round(v * 1000) / 1000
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
      // T-F2-007 (CA-2-019): evento NOMEADO por superfície
      ev.set(
        'acao',
        acao === 'criar'
          ? 'calcular_composicao'
          : acao === 'editar'
            ? 'recalcular_composicao'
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
      console.error('composicao: falha ao registrar evento', err)
    }
  }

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
  if (!prod) pend.push('produto_nao_aprovado_ou_inexistente:' + pid)
  // T-F5-07 (09/12/2026) — O CAMPO OBRIGATÓRIO "ESCONDIA" O MOTIVO.
  //
  // O DEFEITO, medido: `produto_nome` é obrigatório na coleção e só era preenchido quando
  // o produto era encontrardo. Enttão, quando o produto NÃO existia ou não estava aprovado,
  // o create morria em "Failed to create record" (400) — o vendedor na tela via a pendência,
  // mas quem chamava a API recebia erro genérico, sem saber que a causa era o produto.
  //
  // Agora a linha é ACEITA como `nao_calculavel` (que é o desenho da RN-2.010: a linha com
  // pendência é PRESERVADA e nomeada, e nunca trava as demais), com `produto_nome` dizendo
  // o que aconteceu. Sem produto o cálculo não acontece — mas o motivo fica escrito.
  const unidade = prod ? prod.getString('unidade') : r.getString('unidade')
  const loteMin = prod ? prod.getFloat('lote_minimo') : 0
  const tamanho = r.getFloat('tamanho')
  const quantidade = r.getFloat('quantidade')
  // T-F5-07: sem produto, o nome da linha diz o motivo (o campo é obrigatório na coleção)
  if (!prod && !r.getString('produto_nome')) {
    r.set('produto_nome', 'Produto não encontrado ou não aprovado (' + (pid || 'sem id') + ')')
  }
  if (prod) {
    if (!unidade) pend.push('campo_minimo_ausente:unidade')
    if (!loteMin || loteMin <= 0) pend.push('campo_minimo_ausente:lote_minimo')
    if (!tamanho || tamanho <= 0) pend.push('dado_ausente:tamanho')
    if (!quantidade || quantidade <= 0) pend.push('dado_ausente:quantidade')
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
    registrarEvento('criar', '', '', JSON.stringify(pend), 'permitido')
    return res
  }

  // conversão — EMENDA champion 15/10: g e mL iguais (1 mL = 1 g), sem densidade
  const kgPorUn = tamanho / 1000
  const pedidoKg = kgPorUn * quantidade
  let fomula = 'kg = qtd × ' + tamanho + ' ' + unidade + ' ÷ 1000 (mL e g equivalentes)'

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
    sugUn = kgPorUn > 0 ? Math.ceil(loteMin / kgPorUn) : 0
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
  r.set('densidade', 1)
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
  registrarEvento('criar', '', '', regra, 'permitido')
  return res
}, 'composicao')

// ---------- UPDATE: recalcula do zero (idempotente); exceção abaixo do mínimo exige motivo ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'composicao') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const motivo = e.requestInfo().body?.motivo || ''

  function arred(v) {
    return Math.round(v * 1000) / 1000
  }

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
  // EMENDA champion 15/10: densidade NÃO é exigida — g e mL são iguais no cálculo.
  const unidade = prod ? prod.getString('unidade') : r.getString('unidade')
  const loteMin = prod ? prod.getFloat('lote_minimo') : 0
  const tamanho = r.getFloat('tamanho')
  const quantidade = r.getFloat('quantidade')
  if (prod) {
    if (!unidade) pend.push('campo_minimo_ausente:unidade')
    if (!loteMin || loteMin <= 0) pend.push('campo_minimo_ausente:lote_minimo')
    if (!tamanho || tamanho <= 0) pend.push('dado_ausente:tamanho')
    if (!quantidade || quantidade <= 0) pend.push('dado_ausente:quantidade')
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

  const kgPorUn = tamanho / 1000
  const pedidoKg = kgPorUn * quantidade
  let fomula = 'kg = qtd × ' + tamanho + ' ' + unidade + ' ÷ 1000 (mL e g equivalentes)'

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
    sugUn = kgPorUn > 0 ? Math.ceil(loteMin / kgPorUn) : 0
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

  // RN-2.008: aceitar a linha abaixo do mínimo (mantendo o pedido do cliente) é
  // EXCEÇÃO — exige motivo ≥ 10 no campo motivo_ajuste (auditado). Sem motivo, 400.
  // Correção da prova CP-F2-005 (v0.0.124): a flag vem do campo PERSISTIDO excecao_minimo
  // (a flag só no body não sobrevivia ao PATCH) e o motivo é o motivo_ajuste da linha.
  const manterPedido = r.getBool('excecao_minimo')
  const motivoAjuste = r.getString('motivo_ajuste') || motivo
  if (manterPedido && !dentro) {
    if (!motivoAjuste || motivoAjuste.length < 10) {
      throw new BadRequestError(
        'Manter pedido abaixo do lote mínimo exige motivo (mín. 10 caracteres em motivo_ajuste) — exceção auditada (RN-2.008).',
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
  r.set('densidade', 1)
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
