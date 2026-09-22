// pocketbase/hooks/auditoria_pedidos.js
// T-F1-007 — Auditoria server-side das ações sensíveis em `pedidos`.
// Registra ator, papel, ação, campo, antes/depois, motivo (do body quando houver),
// versão e resultado. Escrita na coleção `auditoria` é exclusiva dos hooks.
// Campos sensíveis: estado, vendedor_id (troca de cliente), acesso_extra
// (compartilhamento), razao_social, cnpj, produtos.
// Falha de auditoria NÃO libera a ação: em onRecordUpdateRequest o erro propaga
// e a alteração é negada (RN-1.013).
// ATENÇÃO JSVM: toda a lógica fica INLINE nos callbacks — declarações de nível
// superior não são visíveis dentro dos callbacks (pool de VMs separado).

// ---------- CREATE: registra a criação do pedido ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  const motivo = e.requestInfo().body?.motivo || ''
  const r = e.record

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', ator_id)
    ev.set('ator_nome', ator_nome)
    ev.set('ator_papel', ator_papel)
    ev.set('acao', 'criar')
    ev.set('pedido_id_ref', r.getString('pedido_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', r.getString('pedido_id'))
    ev.set('motivo', motivo)
    ev.set('versao', r.getInt('versao') || 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('auditoria: falha ao registrar criação', err)
    throw new BadRequestError('Auditoria indisponível — a ação sensível não pode ser liberada.')
  }
  return e.next()
}, 'pedidos')

// ---------- UPDATE: registra antes/depois dos campos sensíveis ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  const motivo = e.requestInfo().body?.motivo || ''
  const original = e.record.original()
  const papel = ator_papel

  function registrar(acao, campo, antes, depois, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', ator_id)
      ev.set('ator_nome', ator_nome)
      ev.set('ator_papel', ator_papel)
      ev.set('acao', acao)
      ev.set('pedido_id_ref', e.record.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivo)
      ev.set('versao', e.record.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
      return true
    } catch (err) {
      console.error('auditoria: falha ao registrar', campo, err)
      return false
    }
  }

  // RN-1.012: vendedor não muda responsável (troca de cliente) nem compartilhamento
  if (papel === 'vendedor') {
    const novoVendedor = e.record.getString('vendedor_id')
    const novoAcesso = JSON.stringify(e.record.get('acesso_extra') || [])
    const antigoVendedor = original.getString('vendedor_id')
    const antigoAcesso = JSON.stringify(original.get('acesso_extra') || [])
    if (novoVendedor !== antigoVendedor || novoAcesso !== antigoAcesso) {
      registrar('negar', 'vendedor_id/acesso_extra', antigoVendedor, novoVendedor, 'negado')
      throw new BadRequestError(
        'Somente o gestor pode trocar o responsável ou compartilhar o pedido.',
      )
    }
  }

  const CAMPOS_SENSIVEIS = [
    'estado',
    'vendedor_id',
    'acesso_extra',
    'razao_social',
    'cnpj',
    'produtos',
  ]
  let mudouSensivel = false
  for (const campo of CAMPOS_SENSIVEIS) {
    const antes = original.get(campo)
    const depois = e.record.get(campo)
    const iguais = JSON.stringify(antes ?? null) === JSON.stringify(depois ?? null)
    if (!iguais) {
      mudouSensivel = true
      if (!registrar('editar', campo, antes, depois, 'permitido')) {
        throw new BadRequestError(
          'Auditoria indisponível — a alteração sensível não pode ser liberada.',
        )
      }
    }
  }
  if (!mudouSensivel) {
    registrar('editar', '', '', '', 'permitido')
  }
  return e.next()
}, 'pedidos')

// ---------- DELETE: bloqueado por regra (retenção para sempre) ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', ator_id)
    ev.set('ator_nome', ator_nome)
    ev.set('ator_papel', ator_papel)
    ev.set('acao', 'negar')
    ev.set('pedido_id_ref', e.record.getString('pedido_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('auditoria: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError('Pedidos não podem ser excluídos (retenção permanente).')
}, 'pedidos')
