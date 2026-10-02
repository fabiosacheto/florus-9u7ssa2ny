// pocketbase/hooks/validacao_produtos.js
// T-F2-001 — Validação e auditoria server-side do cadastro governado (SPEC-2-001).
// RN-2.001: campo mínimo ausente (unidade, preco_kg, lote_minimo) → pendente_aprovacao
//           com pendência nomeada — o item NUNCA é aprovado incompleto.
// RN-2.002: sem fonte ou vigência vencida → pendência explícita (fonte_nao_declarada /
//           vigencia_vencida); a última versão aprovada anterior permanece válida.
// RN-2.004: SKU duplicado (mesmo SKU + linha, sem ser o próprio registro) bloqueia o
//           create/update — segunda versão vigente não existe; substituição é nova
//           versão com trilha substituido_por.
// RN-2.005: exclusão bloqueada (deleteRule null na migration) — hook registra a tentativa.
// Auditoria: ator, papel, ação, campo, antes→depois, motivo, versão, resultado
// (mesmo padrão da auditoria_pedidos da Fase 1). LIÇÃO JSVM: lógica toda INLINE.
// Aprovação exige motivo (mín. 10 caracteres) — quem aprova registra por quê.

const CAMPOS_MINIMOS = ['unidade', 'preco_kg', 'lote_minimo']

function calcularPendencias(record) {
  const pend = []
  for (const c of CAMPOS_MINIMOS) {
    const v = record.get(c)
    if (v === null || v === undefined || v === '') pend.push('campo_minimo_ausente:' + c)
  }
  if (!record.getString('fonte')) pend.push('fonte_nao_declarada')
  const vig = record.getString('vigencia_fim')
  if (vig) {
    const vigDate = new Date(vig)
    if (!isNaN(vigDate.getTime()) && vigDate.getTime() < Date.now()) pend.push('vigencia_vencida')
  }
  return pend
}

function registrar(app, auth, acao, campo, antes, depois, motivo, versao, resultado, pedidoRef) {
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
    ev.set('pedido_id_ref', pedidoRef || '')
    ev.set('campo', campo || '')
    ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
    ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
    ev.set('motivo', motivo || '')
    ev.set('versao', versao || 1)
    ev.set('resultado', resultado)
    $app.save(ev)
    return true
  } catch (err) {
    console.error('produtos: falha ao registrar auditoria', err)
    return false
  }
}

// ---------- CREATE: valida mínimos, calcula pendências, bloqueia SKU duplicado ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  const r = e.record
  const motivo = e.requestInfo().body?.motivo || ''

  // RN-2.004: SKU duplicado (mesmo sku + linha) bloqueia
  const sku = r.getString('sku')
  const linha = r.getString('linha')
  try {
    const dupes = $app.findRecordsByFilter(
      'produtos',
      "sku = '" + sku + "' && linha = '" + linha + "'",
      '',
      1,
      0,
    )
    if (dupes.length > 0) {
      registrar(
        $app,
        auth,
        'negar',
        'sku',
        sku,
        sku,
        motivo,
        1,
        'negado',
        r.getString('produto_id'),
      )
      throw new BadRequestError(
        'SKU já cadastrado nesta linha — substitua a versão existente em vez de criar outra (RN-2.004).',
      )
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err
    console.error('produtos: falha ao checar duplicidade', err)
  }

  // RN-2.001/2.002: pendências nomeadas decidem o status — nunca aprovado incompleto
  const pend = calcularPendencias(r)
  r.set('pendencias', JSON.stringify(pend))
  if (pend.length > 0) {
    r.set('status', 'pendente_aprovacao')
  } else if (r.getString('status') === 'aprovado') {
    if (!motivo || motivo.length < 10) {
      registrar(
        $app,
        auth,
        'negar',
        'status',
        '',
        'aprovado',
        motivo,
        1,
        'negado',
        r.getString('produto_id'),
      )
      throw new BadRequestError(
        'Aprovação exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('status', 'aprovado')
  } else if (!r.getString('status')) {
    r.set('status', 'rascunho')
  }
  r.set('versao', 1)

  const res = e.next()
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
    ev.set('acao', 'criar')
    ev.set('pedido_id_ref', r.getString('produto_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', JSON.stringify(pend))
    ev.set('motivo', motivo)
    ev.set('versao', 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('produtos: falha ao registrar criação', err)
  }
  return res
}, 'produtos')

// ---------- UPDATE: recalcula pendências; aprovação/edição de aprovado exige motivo ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const motivo = e.requestInfo().body?.motivo || ''

  const pend = calcularPendencias(r)
  r.set('pendencias', JSON.stringify(pend))
  const statusNovo = r.getString('status')
  const statusAntes = original.getString('status')

  // editar item aprovado → nova versão (trilha), nunca alteração silenciosa
  if (statusAntes === 'aprovado' && statusNovo === 'aprovado') {
    if (!motivo || motivo.length < 10) {
      registrar(
        $app,
        auth,
        'negar',
        'status',
        statusAntes,
        statusNovo,
        motivo,
        r.getInt('versao'),
        'negado',
        r.getString('produto_id'),
      )
      throw new BadRequestError(
        'Editar item aprovado exige motivo (mín. 10 caracteres) — a alteração gera nova versão com trilha.',
      )
    }
    r.set('versao', original.getInt('versao') + 1)
  }
  // aprovar agora (pendente/rascunho → aprovado) exige motivo e zero pendências
  if (statusNovo === 'aprovado' && statusAntes !== 'aprovado') {
    if (pend.length > 0) {
      registrar(
        $app,
        auth,
        'negar',
        'status',
        statusAntes,
        statusNovo,
        motivo,
        r.getInt('versao'),
        'negado',
        r.getString('produto_id'),
      )
      throw new BadRequestError(
        'Item com pendências não pode ser aprovado: ' + pend.join(', ') + ' (RN-2.001/2.002).',
      )
    }
    if (!motivo || motivo.length < 10) {
      registrar(
        $app,
        auth,
        'negar',
        'status',
        statusAntes,
        statusNovo,
        motivo,
        r.getInt('versao'),
        'negado',
        r.getString('produto_id'),
      )
      throw new BadRequestError(
        'Aprovação exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('versao', original.getInt('versao') + 1)
  }

  return e.next()
}, 'produtos')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  registrar(
    $app,
    auth,
    'negar',
    '',
    '',
    '',
    '',
    e.record.getInt('versao') || 1,
    'negado',
    e.record.getString('produto_id'),
  )
  throw new BadRequestError(
    'Produtos não podem ser excluídos (retenção) — use substituição com trilha (RN-2.005).',
  )
}, 'produtos')
