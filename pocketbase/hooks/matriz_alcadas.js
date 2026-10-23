// pocketbase/hooks/matriz_alcadas.js
// T-F2-007 (SPEC-2-004) — aplicação server-side da matriz de alçadas + fail-closed.
// RN-2.019: ação SEM linha na matriz → NEGADA por padrão com pendência nomeada
//           (nada é aprovado em silêncio; champion cadastra a alçada → ação liberada).
// RN-2.018: papel abaixo do exigido → negativa com motivo do servidor + evento auditado.
// RN-2.017: toda ação sensível gera evento de auditoria completo (ator, papel, antes→depois,
//           motivo, versão, resultado) — falha de log NÃO conclui a ação.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks (pool de VMs separado — lição T-F1-007).
// Escopo: superfícies da Fase 2 (produtos, composicao, investimento). A trilha de preço
// (trilha_preco) já tem alçada própria fail-closed no hook trilha_preco.js (T-F2-006).
// A Fase 1 (pedidos) NÃO é tocada — auditoria_pedidos.js permanece como está.

function registrarEventoAlcada(e, acao, superficie, ref, antes, depois, resultado, motivoExtra) {
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    const auth = e.auth
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', auth ? auth.get('role') || '' : '')
    ev.set('acao', acao)
    ev.set('pedido_id_ref', ref || '')
    ev.set('campo', superficie)
    ev.set('antes', antes || '')
    ev.set('depois', depois || '')
    ev.set('motivo', motivoExtra || '')
    ev.set('versao', 1)
    ev.set('resultado', resultado)
    $app.save(ev)
  } catch (err) {
    // RN-2.017: falha de log → ação não conclui
    throw new BadRequestError(
      'Falha ao registrar a ação na auditoria — a ação não é concluída (RN-2.017).',
    )
  }
}

function checarAlcada(e, superficie, acao) {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  let linha = null
  try {
    const encontrados = $app.findRecordsByFilter(
      'matriz_alcadas',
      "superficie = '" + superficie + "' && acao = '" + acao + "'",
      '',
      1,
      0,
    )
    linha = encontrados.length > 0 ? encontrados[0] : null
  } catch (_) {
    linha = null
  }
  if (!linha) {
    // RN-2.019 — fail-closed: sem alçada definida, negar por padrão
    registrarEventoAlcada(
      e,
      acao,
      superficie,
      '',
      '',
      '',
      'negado',
      'Sem alçada definida na matriz — negado por padrão (fail-closed, RN-2.019).',
    )
    throw new BadRequestError(
      'Ação "' +
        acao +
        '" sem alçada definida na matriz de alçadas — negada por padrão (fail-closed, RN-2.019). Peça ao administrador para cadastrar a alçada.',
    )
  }
  const minimo = linha.getString('papel_minimo')
  const HIERARQUIA = { vendedor: 0, lead: 0, gestor: 1, admin: 2 }
  const nivelPapel = HIERARQUIA[papel] !== undefined ? HIERARQUIA[papel] : -1
  const nivelMinimo = HIERARQUIA[minimo] !== undefined ? HIERARQUIA[minimo] : 99
  if (nivelPapel < nivelMinimo) {
    // RN-2.018 — negativa com motivo do servidor + evento auditado
    registrarEventoAlcada(
      e,
      acao,
      superficie,
      '',
      '',
      '',
      'negado',
      'Papel "' +
        (papel || 'sem papel') +
        '" sem alçada para "' +
        acao +
        '" (exige ' +
        minimo +
        ') — RN-2.018.',
    )
    throw new BadRequestError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não tem alçada para "' +
        acao +
        '" nesta superfície — exige ' +
        minimo +
        ' (RN-2.018).',
    )
  }
  return linha
}

// ---------- produtos: CREATE/UPDATE sensíveis passam pela matriz ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  // cadastro é ação de gestor/admin (matriz: catalogo/cadastrar_produto)
  checarAlcada(e, 'catalogo', 'cadastrar_produto')
  return e.next()
}, 'produtos')

onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'produtos') return e.next()
  const original = e.record.original()
  const statusNovo = e.record.getString('status')
  const statusAntes = original.getString('status')
  // aprovação de item (pendente/rascunho → aprovado) é ação de alçada
  if (statusNovo === 'aprovado' && statusAntes !== 'aprovado') {
    checarAlcada(e, 'catalogo', 'aprovar_produto')
  }
  return e.next()
}, 'produtos')

// ---------- investimento: cálculo é ação de gestor/admin (bloco já é gestor/admin na UI) ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'investimento') return e.next()
  checarAlcada(e, 'investimento', 'calcular_investimento')
  return e.next()
}, 'investimento')

// ---------- composicao: cálculo segue a RLS do vendedor (dono do pedido) — sem alçada extra ----------
// (a composição é calculada pelo vendedor no próprio pedido; a matriz não exige alçada
//  para calcular, só para aprovar — e aprovação de composição não existe no fluxo atual)
