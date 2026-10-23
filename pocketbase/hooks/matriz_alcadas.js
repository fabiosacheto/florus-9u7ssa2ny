// pocketbase/hooks/matriz_alcadas.js
// T-F2-007 (SPEC-2-004) — aplicação server-side da matriz de alçadas + fail-closed.
// RN-2.019: ação SEM linha na matriz → NEGADA por padrão com pendência nomeada
//           (nada é aprovado em silêncio; champion cadastra a alçada → ação liberada).
// RN-2.018: papel abaixo do exigido → negativa com motivo do servidor + evento auditado.
// RN-2.017: toda ação sensível gera evento de auditoria completo — falha de log NÃO conclui.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks (pool de VMs separado — lição T-F1-007
// reafirmada pelo QA da v0.0.146: top-level 'checarAlcada' não é visível no callback).
// Escopo: superfícies da Fase 2 (produtos, investimento). A trilha de preço (trilha_preco)
// já tem alçada própria fail-closed no hook trilha_preco.js (T-F2-006). A Fase 1 (pedidos)
// NÃO é tocada — auditoria_pedidos.js permanece como está.

// ---------- produtos: CREATE/UPDATE sensíveis passam pela matriz ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  // 1) ler a alçada na matriz (INLINE)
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
  // 2) fail-closed: sem alçada definida → negar por padrão (RN-2.019)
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
  // 3) papel abaixo do exigido → negativa com motivo do servidor (RN-2.018)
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
  return e.next()
}, 'produtos')

onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const original = e.record.original()
  const statusNovo = e.record.getString('status')
  const statusAntes = original.getString('status')
  // aprovação de item (pendente/rascunho → aprovado) é ação de alçada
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

// ---------- investimento: cálculo é ação de gestor/admin ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'investimento') return e.next()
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

// ---------- composicao: cálculo segue a RLS do vendedor (dono do pedido) — sem alçada extra ----------
// (a composição é calculada pelo vendedor no próprio pedido; a matriz não exige alçada
//  para calcular, só para aprovar — e aprovação de composição não existe no fluxo atual)
