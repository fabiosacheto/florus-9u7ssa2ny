// pocketbase/hooks/rollback_transversal.js
// T-F2-008 (SPEC-2-004) — rollback transversal das superfícies da Fase 2 (CA-2-022, RN-2.020).
// Padrão da trilha de preço (T-F2-006): rollback = NOVO registro com rollback_de restaurando
// o estado anterior — NUNCA alteração silenciosa; trilha íntegra; recibo na auditoria.
// Zero vigentes duplicadas: o registro revertido é marcado substituído pelo novo (pedidos)
// ou o estado é revertido em nova versão (produtos/composicao/investimento).
// Alçada: matriz_alcadas (rollback_produto/rollback_investimento/rollback_composicao = gestor,
// semente 0030) — vendedor negado com motivo do servidor + evento auditado (RN-2.018/2.019).
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks (lição T-F1-007 + v0.0.146).
// Um callback POR coleção (lição v0.0.146: hook global derruba TODOS os creates).

// ---------- produtos: rollback de versão ----------
onRecordUpdateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  if (body.acao !== 'rollback') return e.next()
  const original = e.record.original()
  const motivo = body.motivo || ''
  const ref = original.getString('produto_id')

  // 1) alçada (matriz: catalogo/rollback_produto = gestor) — INLINE
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'catalogo' && acao = 'rollback_produto'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  function negar(acaoNome, motivoNeg) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acaoNome)
      ev.set('pedido_id_ref', ref)
      ev.set('campo', 'catalogo')
      ev.set('resultado', 'negado')
      ev.set('motivo', motivoNeg)
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(motivoNeg)
  }
  if (!linha)
    negar(
      'rollback_produto',
      'Ação "rollback_produto" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
    )
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo)
    negar(
      'rollback_produto',
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para rollback de produto — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  if (!motivo || motivo.length < 10)
    negar(
      'rollback_produto',
      'Rollback exige motivo (mín. 10 caracteres) — recibo na auditoria (D4).',
    )

  // 2) localizar a versão anterior aprovada (trilha substituido_por, versão imediatamente anterior)
  const pid = original.getString('produto_id')
  let anterior = null
  try {
    const versoes = $app.findRecordsByFilter(
      'produtos',
      "produto_id = '" + pid + "'",
      '-versao',
      10,
      0,
    )
    for (const v of versoes) {
      if (v.id === original.id) continue
      if (v.getInt('versao') < original.getInt('versao')) {
        anterior = v
        break
      }
    }
  } catch (_) {
    anterior = null
  }
  if (!anterior)
    negar(
      'rollback_produto',
      'Rollback sem versão anterior para restaurar — nada a reverter (CA-2-022).',
    )

  // 3) restaurar: o registro atual vira nova versão com os dados da anterior (trilha íntegra)
  e.record.set('nome', anterior.getString('nome'))
  e.record.set('sku', anterior.getString('sku'))
  e.record.set('linha', anterior.getString('linha'))
  e.record.set('unidade', anterior.getString('unidade'))
  e.record.set('preco_kg', anterior.getFloat('preco_kg'))
  e.record.set('lote_minimo', anterior.getFloat('lote_minimo'))
  e.record.set('fonte', anterior.getString('fonte'))
  e.record.set('vigencia_fim', anterior.getString('vigencia_fim'))
  e.record.set('status', anterior.getString('status'))
  e.record.set('versao', original.getInt('versao') + 1)
  e.record.set('rollback_de', original.id)

  const res = e.next()
  // 4) recibo na auditoria (RN-2.017)
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', papel)
    ev.set('acao', 'rollback_produto')
    ev.set('pedido_id_ref', pid)
    ev.set('campo', 'versao')
    ev.set(
      'antes',
      'v' + original.getInt('versao') + ' (preco ' + original.getFloat('preco_kg') + ')',
    )
    ev.set(
      'depois',
      'v' +
        (original.getInt('versao') + 1) +
        ' restaurada de v' +
        anterior.getInt('versao') +
        ' (preco ' +
        anterior.getFloat('preco_kg') +
        ')',
    )
    ev.set('motivo', motivo)
    ev.set('versao', original.getInt('versao') + 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    throw new BadRequestError(
      'Falha ao registrar o rollback na auditoria — ação não concluída (RN-2.017).',
    )
  }
  return res
}, 'produtos')

// ---------- investimento: rollback do estado ----------
onRecordUpdateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  if (body.acao !== 'rollback') return e.next()
  const original = e.record.original()
  const motivo = body.motivo || ''

  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'investimento' && acao = 'rollback_investimento'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  function negarInv(acaoNome, motivoNeg) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acaoNome)
      ev.set('pedido_id_ref', original.getString('pedido_id'))
      ev.set('campo', 'investimento')
      ev.set('resultado', 'negado')
      ev.set('motivo', motivoNeg)
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(motivoNeg)
  }
  if (!linha)
    negarInv(
      'rollback_investimento',
      'Ação "rollback_investimento" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
    )
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo)
    negarInv(
      'rollback_investimento',
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para rollback de investimento — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  if (!motivo || motivo.length < 10)
    negarInv(
      'rollback_investimento',
      'Rollback exige motivo (mín. 10 caracteres) — recibo na auditoria (D4).',
    )

  const estadoAntes = original.getString('estado')
  const estadoAnterior = body.estado_anterior || ''
  if (!estadoAnterior)
    negarInv(
      'rollback_investimento',
      'Rollback exige estado_anterior (estado válido a restaurar) — nada inferido (RN-2.011).',
    )

  e.record.set('estado', estadoAnterior)
  e.record.set('rollback_de', original.id)

  const res = e.next()
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', papel)
    ev.set('acao', 'rollback_investimento')
    ev.set('pedido_id_ref', original.getString('pedido_id'))
    ev.set('campo', 'estado')
    ev.set('antes', estadoAntes)
    ev.set('depois', estadoAnterior)
    ev.set('motivo', motivo)
    ev.set('versao', 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    throw new BadRequestError(
      'Falha ao registrar o rollback na auditoria — ação não concluída (RN-2.017).',
    )
  }
  return res
}, 'investimento')

// ---------- composicao: rollback da exceção de mínimo ----------
onRecordUpdateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  if (body.acao !== 'rollback') return e.next()
  const original = e.record.original()
  const motivo = body.motivo || ''

  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'composicao' && acao = 'rollback_composicao'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  function negarComp(acaoNome, motivoNeg) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acaoNome)
      ev.set('pedido_id_ref', original.getString('pedido_id'))
      ev.set('campo', 'composicao')
      ev.set('resultado', 'negado')
      ev.set('motivo', motivoNeg)
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(motivoNeg)
  }
  if (!linha)
    negarComp(
      'rollback_composicao',
      'Ação "rollback_composicao" sem alçada definida na matriz — negada por padrão (fail-closed, RN-2.019).',
    )
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo)
    negarComp(
      'rollback_composicao',
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para rollback de composição — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  if (!motivo || motivo.length < 10)
    negarComp(
      'rollback_composicao',
      'Rollback exige motivo (mín. 10 caracteres) — recibo na auditoria (D4).',
    )

  // rollback da exceção: reverte excecao_minimo e deixa o hook calculo_composicao recalcular
  e.record.set('excecao_minimo', false)
  e.record.set('motivo_ajuste', '')

  const res = e.next()
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', papel)
    ev.set('acao', 'rollback_composicao')
    ev.set('pedido_id_ref', original.getString('pedido_id'))
    ev.set('campo', 'excecao_minimo')
    ev.set('antes', 'excecao_minimo=true')
    ev.set('depois', 'excecao_minimo=false (recalculado pelo motor)')
    ev.set('motivo', motivo)
    ev.set('versao', original.getInt('versao') || 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    throw new BadRequestError(
      'Falha ao registrar o rollback na auditoria — ação não concluída (RN-2.017).',
    )
  }
  return res
}, 'composicao')
