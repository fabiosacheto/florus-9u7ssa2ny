// pocketbase/hooks/matriz_alcadas.js
// T-F2-007 (SPEC-2-004) — aplicação server-side da matriz de alçadas + fail-closed.
// RN-2.019: ação SEM linha na matriz → NEGADA por padrão com pendência nomeada.
// RN-2.018: papel abaixo do exigido → negativa com motivo do servidor + evento auditado.
// RN-2.017: toda ação sensível gera evento de auditoria — falha de log NÃO conclui.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks (lição T-F1-007 reafirmada na v0.0.146).
// LIÇÃO v0.0.146→147: onRecordCreateRequest SEM filtro de coleção intercepta TODOS os
// creates do sistema (pedidos, dominios, trilha_preco... devolviam 404) — o handler
// global roda para toda coleção e o e.next() dentro de try/catch engole o fluxo.
// CORREÇÃO: um callback POR coleção, com filtro no registro (padrão dos hooks existentes).
// Escopo: produtos (cadastrar/aprovar) e investimento (calcular). A trilha de preço já tem
// alçada própria fail-closed (trilha_preco.js, T-F2-006); Fase 1 (pedidos) NÃO é tocada.

// ---------- produtos: CREATE (cadastrar_produto) ----------
onRecordCreateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'catalogo' && acao = 'cadastrar_produto'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  if (!linha) {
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
      ev.set('acao', 'cadastrar_produto')
      ev.set('campo', 'catalogo')
      ev.set('resultado', 'negado')
      ev.set('motivo', 'Sem alçada definida na matriz — negado por padrão (fail-closed, RN-2.019).')
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Ação "cadastrar_produto" sem alçada definida na matriz de alçadas — negada por padrão (fail-closed, RN-2.019). Peça ao administrador para cadastrar a alçada.',
    )
  }
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo) {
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
      ev.set('acao', 'cadastrar_produto')
      ev.set('campo', 'catalogo')
      ev.set('resultado', 'negado')
      ev.set(
        'motivo',
        'Papel "' +
          (papel || 'sem papel') +
          '" sem alçada para "cadastrar_produto" (exige ' +
          minimo +
          ') — RN-2.018.',
      )
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para cadastrar produto no catálogo — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  }
  e.next()
}, 'produtos')

// ---------- produtos: UPDATE (aprovar_produto quando pendente/rascunho → aprovado) ----------
onRecordUpdateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const original = e.record.original()
  const statusNovo = e.record.getString('status')
  const statusAntes = original.getString('status')
  if (!(statusNovo === 'aprovado' && statusAntes !== 'aprovado')) return e.next()
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'catalogo' && acao = 'aprovar_produto'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  if (!linha) {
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
      ev.set('acao', 'aprovar_produto')
      ev.set('campo', 'catalogo')
      ev.set('resultado', 'negado')
      ev.set('motivo', 'Sem alçada definida na matriz — negado por padrão (fail-closed, RN-2.019).')
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Ação "aprovar_produto" sem alçada definida na matriz de alçadas — negada por padrão (fail-closed, RN-2.019).',
    )
  }
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo) {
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
      ev.set('acao', 'aprovar_produto')
      ev.set('campo', 'catalogo')
      ev.set('resultado', 'negado')
      ev.set(
        'motivo',
        'Papel "' +
          (papel || 'sem papel') +
          '" sem alçada para "aprovar_produto" (exige ' +
          minimo +
          ') — RN-2.018.',
      )
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para aprovar produto no catálogo — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  }
  return e.next()
}, 'produtos')

// v0.0.149: recarga forçada dos hooks após o incidente do hook global (v0.0.146).

// ---------- investimento: CREATE (calcular_investimento) ----------
onRecordCreateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'investimento' && acao = 'calcular_investimento'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  if (!linha) {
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
      ev.set('acao', 'calcular_investimento')
      ev.set('campo', 'investimento')
      ev.set('resultado', 'negado')
      ev.set('motivo', 'Sem alçada definida na matriz — negado por padrão (fail-closed, RN-2.019).')
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Ação "calcular_investimento" sem alçada definida na matriz de alçadas — negada por padrão (fail-closed, RN-2.019).',
    )
  }
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo) {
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
      ev.set('acao', 'calcular_investimento')
      ev.set('campo', 'investimento')
      ev.set('resultado', 'negado')
      ev.set(
        'motivo',
        'Papel "' +
          (papel || 'sem papel') +
          '" sem alçada para "calcular_investimento" (exige ' +
          minimo +
          ') — RN-2.018.',
      )
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para calcular investimento — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  }
  return e.next()
}, 'investimento')

// ---------- investimento: UPDATE (aprovar_investimento — mudança de estado passa pela matriz) ----------
onRecordUpdateRequest((e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  // rollback tem alçada PRÓPRIA (rollback_investimento = gestor, hook rollback_transversal)
  // — não pode cair na alçada de aprovar_investimento (admin)
  if (body.acao === 'rollback') return e.next()
  const original = e.record.original()
  const estadoNovo = e.record.getString('estado')
  const estadoAntes = original.getString('estado')
  if (estadoNovo === estadoAntes) return e.next()
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = 'investimento' && acao = 'aprovar_investimento'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  if (!linha) {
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
      ev.set('acao', 'aprovar_investimento')
      ev.set('campo', 'investimento')
      ev.set('antes', estadoAntes)
      ev.set('depois', estadoNovo)
      ev.set('resultado', 'negado')
      ev.set('motivo', 'Sem alçada definida na matriz — negado por padrão (fail-closed, RN-2.019).')
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Ação "aprovar_investimento" sem alçada definida na matriz de alçadas — negada por padrão (fail-closed, RN-2.019).',
    )
  }
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo) {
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
      ev.set('acao', 'aprovar_investimento')
      ev.set('campo', 'investimento')
      ev.set('antes', estadoAntes)
      ev.set('depois', estadoNovo)
      ev.set('resultado', 'negado')
      ev.set(
        'motivo',
        'Papel "' +
          (papel || 'sem papel') +
          '" sem alçada para "aprovar_investimento" (exige ' +
          minimo +
          ') — RN-2.018.',
      )
      $app.save(ev)
    } catch (err2) {
      throw new BadRequestError(
        'Falha ao registrar a negação na auditoria — ação não concluída (RN-2.017).',
      )
    }
    throw new BadRequestError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para aprovar investimento — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  }
  return e.next()
}, 'investimento')
