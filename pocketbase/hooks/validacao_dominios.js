// pocketbase/hooks/validacao_dominios.js
// T-F2-001 — Emenda champion (09/10/2026): governança de Linhas e Fontes.
// RN: valor duplicado (mesmo tipo + valor) bloqueia o create — a lista é única;
//     alteração/exclusão lógica (ativo=false) auditadas; exclusão física bloqueada
//     pela migration (deleteRule null) — o hook registra a tentativa.
// ATENÇÃO JSVM: lógica toda INLINE nos callbacks (lição T-F1-007).

// ---------- CREATE: bloqueia duplicado; auditado ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'dominios') return e.next()
  const auth = e.auth
  const r = e.record
  const tipo = r.getString('tipo')
  const valor = r.getString('valor').trim()
  r.set('valor', valor)
  try {
    const dupes = $app.findRecordsByFilter(
      'dominios',
      "tipo = '" + tipo + "' && valor = '" + valor + "'",
      '',
      1,
      0,
    )
    if (dupes.length > 0) {
      throw new BadRequestError(
        'Já existe "' + valor + '" nesta lista — altere o existente em vez de criar outro.',
      )
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err
    console.error('dominios: falha ao checar duplicidade', err)
  }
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
    ev.set('pedido_id_ref', tipo + ':' + valor)
    ev.set('campo', 'valor')
    ev.set('antes', '')
    ev.set('depois', valor)
    ev.set('motivo', e.requestInfo().body?.motivo || '')
    ev.set('versao', 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('dominios: falha ao registrar criação', err)
  }
  return res
}, 'dominios')

// ---------- UPDATE: auditado (antes → depois) ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'dominios') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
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
    ev.set('acao', 'editar')
    ev.set('pedido_id_ref', original.getString('tipo') + ':' + original.getString('valor'))
    ev.set('campo', 'valor')
    ev.set('antes', original.getString('valor') + (original.getBool('ativo') ? '' : ' (inativo)'))
    ev.set('depois', r.getString('valor') + (r.getBool('ativo') ? '' : ' (inativo)'))
    ev.set('motivo', e.requestInfo().body?.motivo || '')
    ev.set('versao', 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('dominios: falha ao registrar alteração', err)
  }
  return res
}, 'dominios')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'dominios') return e.next()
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
    ev.set('pedido_id_ref', e.record.getString('tipo') + ':' + e.record.getString('valor'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('dominios: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Listas não podem ter itens excluídos fisicamente (retenção) — desative o item (exclusão lógica).',
  )
}, 'dominios')
