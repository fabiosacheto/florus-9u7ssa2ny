// pocketbase/hooks/validacao_produtos.js
// T-F2-001 — Validação e auditoria server-side do cadastro governado (SPEC-2-001).
// RN-2.001: campo mínimo ausente (unidade, preco_kg, lote_minimo) → pendente_aprovacao
//           com pendência nomeada — o item NUNCA é aprovado incompleto.
// RN-2.002: sem fonte ou vigência vencida → pendência explícita (fonte_nao_declarada /
//           vigencia_vencida); a última versão aprovada anterior permanece válida.
// RN-2.004: SKU duplicado (mesmo SKU + linha) bloqueia o create — segunda versão
//           vigente não existe; substituição é nova versão com trilha substituido_por.
// RN-2.005: exclusão bloqueada (deleteRule null na migration) — hook registra a tentativa.
// Auditoria: ator, papel, ação, campo, antes→depois, motivo, versão, resultado
// (mesmo padrão da auditoria_pedidos da Fase 1).
// ATENÇÃO JSVM: toda a lógica fica INLINE nos callbacks — declarações de nível
// superior não são visíveis dentro dos callbacks (pool de VMs separado; lint falhou na
// v0.0.92 por calcularPendencias/registrar top-level).

// ---------- CREATE: valida mínimos, calcula pendências, bloqueia SKU duplicado ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  const r = e.record
  const motivo = e.requestInfo().body?.motivo || ''

  // pendências nomeadas (RN-2.001/2.002) — INLINE
  const pend = []
  const CAMPOS_MINIMOS = ['unidade', 'preco_kg', 'lote_minimo']
  for (const c of CAMPOS_MINIMOS) {
    const v = r.get(c)
    // PocketBase normaliza number ausente para 0 — preço/lote 0 são AUSENTES (RN-2.001)
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && v <= 0))
      pend.push('campo_minimo_ausente:' + c)
  }
  if (!r.getString('fonte')) pend.push('fonte_nao_declarada')
  const vig = r.getString('vigencia_fim')
  if (vig) {
    const vigDate = new Date(vig)
    if (!isNaN(vigDate.getTime()) && vigDate.getTime() < Date.now()) pend.push('vigencia_vencida')
  }
  r.set('pendencias', JSON.stringify(pend))

  // RN-2.004: SKU duplicado (mesmo sku + linha) bloqueia — INLINE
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
      let evNeg = null
      try {
        const colA = $app.findCollectionByNameOrId('auditoria')
        evNeg = new Record(colA)
        evNeg.set(
          'event_id',
          'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        )
        evNeg.set('ator_id', auth ? auth.id : '')
        evNeg.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
        evNeg.set('ator_papel', auth ? auth.get('role') || '' : '')
        evNeg.set('acao', 'negar')
        evNeg.set('pedido_id_ref', r.getString('produto_id'))
        evNeg.set('campo', 'sku')
        evNeg.set('antes', sku)
        evNeg.set('depois', sku)
        evNeg.set('motivo', motivo)
        evNeg.set('versao', 1)
        evNeg.set('resultado', 'negado')
        $app.save(evNeg)
      } catch (err2) {
        console.error('produtos: falha ao registrar negação de duplicidade', err2)
      }
      throw new BadRequestError(
        'SKU já cadastrado nesta linha — substitua a versão existente em vez de criar outra (RN-2.004).',
      )
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err
    console.error('produtos: falha ao checar duplicidade', err)
  }

  // status: pendências decidem — nunca aprovado incompleto; aprovação exige motivo
  if (pend.length > 0) {
    r.set('status', 'pendente_aprovacao')
  } else if (r.getString('status') === 'aprovado') {
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Aprovação exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('status', 'aprovado')
  } else if (!r.getString('status')) {
    r.set('status', 'rascunho')
  }
  r.set('versao', 1)

  // LIÇÃO T-F1-009: primeiro e.next() cria o registro; auditoria DEPOIS (sem evento órfão)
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
    // T-F2-007 (CA-2-019): evento NOMEADO por superfície
    ev.set('acao', 'criar_produto')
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

  // pendências recalculadas — INLINE
  const pend = []
  const CAMPOS_MINIMOS = ['unidade', 'preco_kg', 'lote_minimo']
  for (const c of CAMPOS_MINIMOS) {
    const v = r.get(c)
    // PocketBase normaliza number ausente para 0 — preço/lote 0 são AUSENTES (RN-2.001)
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && v <= 0))
      pend.push('campo_minimo_ausente:' + c)
  }
  if (!r.getString('fonte')) pend.push('fonte_nao_declarada')
  const vig = r.getString('vigencia_fim')
  if (vig) {
    const vigDate = new Date(vig)
    if (!isNaN(vigDate.getTime()) && vigDate.getTime() < Date.now()) pend.push('vigencia_vencida')
  }
  r.set('pendencias', JSON.stringify(pend))

  const statusNovo = r.getString('status')
  const statusAntes = original.getString('status')

  // editar item aprovado → nova versão (trilha), nunca alteração silenciosa
  if (statusAntes === 'aprovado' && statusNovo === 'aprovado') {
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Editar item aprovado exige motivo (mín. 10 caracteres) — a alteração gera nova versão com trilha.',
      )
    }
    r.set('versao', original.getInt('versao') + 1)
  }
  // aprovar agora (pendente/rascunho → aprovado) exige motivo e zero pendências
  if (statusNovo === 'aprovado' && statusAntes !== 'aprovado') {
    if (pend.length > 0) {
      throw new BadRequestError(
        'Item com pendências não pode ser aprovado: ' + pend.join(', ') + ' (RN-2.001/2.002).',
      )
    }
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Aprovação exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('versao', original.getInt('versao') + 1)
  }

  // T-F2-007 (CA-2-019): UPDATE de produto hoje NÃO gerava evento na auditoria central
  // (achado da T-F2-004) — agora gera evento nomeado com antes→depois do status.
  if (statusNovo !== statusAntes || motivo) {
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
      ev.set(
        'acao',
        statusNovo === 'aprovado' && statusAntes !== 'aprovado'
          ? 'aprovar_produto'
          : 'editar_produto',
      )
      ev.set('pedido_id_ref', r.getString('produto_id'))
      ev.set('campo', 'status')
      ev.set('antes', statusAntes)
      ev.set('depois', statusNovo)
      ev.set('motivo', motivo)
      ev.set('versao', r.getInt('versao') || original.getInt('versao') || 1)
      ev.set('resultado', 'permitido')
      $app.save(ev)
    } catch (err) {
      console.error('produtos: falha ao registrar edição/aprovação', err)
    }
    return res
  }

  return e.next()
}, 'produtos')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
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
    ev.set('pedido_id_ref', e.record.getString('produto_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('produtos: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Produtos não podem ser excluídos (retenção) — use substituição com trilha (RN-2.005).',
  )
}, 'produtos')
