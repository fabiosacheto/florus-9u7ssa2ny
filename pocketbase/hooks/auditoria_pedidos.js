// pocketbase/hooks/auditoria_pedidos.js
// T-F1-007 — Auditoria server-side das ações sensíveis em `pedidos`.
// Registra ator, papel, ação, campo, antes/depois, motivo (do body quando houver),
// versão e resultado. Escrita na coleção `auditoria` é exclusiva dos hooks.
// Campos sensíveis: estado, vendedor_id (troca de cliente), acesso_extra
// (compartilhamento), razao_social, cnpj, produtos.
// Falha de auditoria NÃO libera a ação: em onRecordUpdateRequest o erro propaga
// e a alteração é negada (RN-1.013).

const CAMPOS_SENSIVEIS = [
  'estado',
  'vendedor_id',
  'acesso_extra',
  'razao_social',
  'cnpj',
  'produtos',
]

function atorDe(e) {
  const auth = e.auth
  return {
    ator_id: auth ? auth.id : '',
    ator_nome: auth ? auth.get('name') || auth.get('email') || '' : '',
    ator_papel: auth ? auth.get('role') || '' : '',
  }
}

function registrarAuditoria(app, base, acao, pedido, campo, antes, depois, resultado) {
  const col = app.findCollectionByNameOrId('auditoria')
  const ev = new Record(col)
  ev.set('event_id', 'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8))
  ev.set('ator_id', base.ator_id)
  ev.set('ator_nome', base.ator_nome)
  ev.set('ator_papel', base.ator_papel)
  ev.set('acao', acao)
  ev.set('pedido_id_ref', pedido ? pedido.getString('pedido_id') : '')
  ev.set('campo', campo)
  ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
  ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
  ev.set('motivo', base.motivo || '')
  ev.set('versao', pedido ? pedido.getInt('versao') || 1 : 1)
  ev.set('resultado', resultado)
  app.save(ev)
}

// ---------- CREATE: registra a criação do pedido ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const base = atorDe(e)
  base.motivo = e.requestInfo().body?.motivo || ''
  const r = e.record
  registrarAuditoria($app, base, 'criar', r, '', '', r.getString('pedido_id'), 'permitido')
  return e.next()
}, 'pedidos')

// ---------- UPDATE: registra antes/depois dos campos sensíveis ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const base = atorDe(e)
  base.motivo = e.requestInfo().body?.motivo || ''
  const original = e.record.original()
  const papel = base.ator_papel

  // RN-1.012: vendedor não muda responsável (troca de cliente) nem compartilhamento
  if (papel === 'vendedor') {
    const novoVendedor = e.record.getString('vendedor_id')
    const novoAcesso = JSON.stringify(e.record.get('acesso_extra') || [])
    const antigoVendedor = original.getString('vendedor_id')
    const antigoAcesso = JSON.stringify(original.get('acesso_extra') || [])
    if (novoVendedor !== antigoVendedor || novoAcesso !== antigoAcesso) {
      registrarAuditoria(
        $app,
        base,
        'negar',
        e.record,
        'vendedor_id/acesso_extra',
        antigoVendedor,
        novoVendedor,
        'negado',
      )
      throw new BadRequestError(
        'Somente o gestor pode trocar o responsável ou compartilhar o pedido.',
      )
    }
  }

  let mudouSensivel = false
  for (const campo of CAMPOS_SENSIVEIS) {
    const antes = original.get(campo)
    const depois = e.record.get(campo)
    const iguais = JSON.stringify(antes ?? null) === JSON.stringify(depois ?? null)
    if (!iguais) {
      mudouSensivel = true
      registrarAuditoria($app, base, 'editar', e.record, campo, antes, depois, 'permitido')
    }
  }
  if (!mudouSensivel) {
    registrarAuditoria($app, base, 'editar', e.record, '', '', '', 'permitido')
  }
  return e.next()
}, 'pedidos')

// ---------- DELETE: bloqueado por regra (retenção para sempre) ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const base = atorDe(e)
  registrarAuditoria($app, base, 'negar', e.record, '', '', '', 'negado')
  throw new BadRequestError('Pedidos não podem ser excluídos (retenção permanente).')
}, 'pedidos')
