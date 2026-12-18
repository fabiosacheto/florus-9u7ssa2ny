// pocketbase/hooks/followup_proxima_acao.js
// T-F4-001 (SPEC-4-001, onda 1) — a PRÓXIMA AÇÃO nasce do envio registrado (CA-4-001).
//
// REGRA DA FASE: o follow-up NÃO envia mensagem, NÃO negocia, NÃO desqualifica e NÃO fecha
// sozinho. Ele diz o que acontece agora, quem faz e até quando, e registra.
//
// POR QUE `onRecordAfterCreateSuccess`: roda DEPOIS do commit do envio. Se a próxima ação
// falhar, o envio (ato do vendedor) permanece e a falta aparece na fila como "envio sem
// próxima ação" — o caminho de recuperação manual previsto na SPEC.
//
// CORREÇÃO DESTA VERSÃO (v0.0.225): o hook estava com filtro de coleção no segundo argumento e
// chamando e.next() — em hook "after success" não há e.next(); o resultado era o envio ser
// gravado e NENHUMA próxima ação nascer. Agora: sem filtro, guarda pelo nome da coleção.
//
// IDEMPOTÊNCIA: índice único em `followups.envio_id` + checagem antes de gravar.
//
// LIÇÃO JSVM: tudo INLINE no callback.

// CORREÇÃO 18/12/2026 (segurança/estabilidade): o hook rodava para TODAS as coleções e
// nunca chamava e.next(). Em "after success" isso impede o tempo real e os demais hooks
// de qualquer criação no sistema. Agora: e.next() no finally, em todo caminho.
onRecordAfterCreateSuccess((e) => {
  try {
    if (!e.collection || e.collection.name !== 'envios') return

    const env = e.record
    const envioId = env.getString('envio_id')
    if (!envioId) return

    // só envio aguardando desfecho ganha próxima ação
    if (env.getString('estado') !== 'enviado') return

    let jaExiste = null
    try {
      jaExiste = $app.findFirstRecordByData('followups', 'envio_id', envioId)
    } catch (_) {
      jaExiste = null
    }
    if (jaExiste) return

    let slaDias = 3
    try {
      const cfg = $app.findFirstRecordByData('config_followup', 'chave', 'followup')
      slaDias = cfg.getInt('sla_dias') || 3
    } catch (_) {
      slaDias = 3
    }

    const enviadoEmStr = String(
      env.getString('enviado_em') || env.getString('created') || '',
    ).replace(' ', 'T')
    const enviadoEm = new Date(enviadoEmStr)
    const base = isNaN(enviadoEm.getTime()) ? new Date() : enviadoEm
    const prazo = new Date(base.getTime() + slaDias * 24 * 60 * 60 * 1000)

    const ano = new Date().getFullYear()
    let seq = 0
    try {
      const anteriores = $app.findRecordsByFilter('followups', '', '-followup_id', 500, 0)
      for (const x of anteriores) {
        const partes = String(x.getString('followup_id') || '').split('-')
        const n = parseInt(partes[2], 10)
        if (!isNaN(n) && n > seq) seq = n
      }
    } catch (_) {
      seq = 0
    }

    const f = new Record($app.findCollectionByNameOrId('followups'))
    f.set('followup_id', 'FU-' + ano + '-' + String(seq + 1).padStart(4, '0'))
    f.set('envio_id', envioId)
    f.set('pedido_id', env.getString('pedido_id') || '')
    f.set('cliente_nome', env.getString('cliente_nome') || '')
    f.set('documento_id', env.getString('documento_id') || '')
    f.set('documento_versao', env.getInt('documento_versao') || 0)
    f.set('canal', env.getString('canal') || '')
    f.set('destinatario', env.getString('destinatario') || '')
    f.set(
      'proxima_acao',
      'Confirmar com o cliente o recebimento da proposta e esclarecer as dúvidas',
    )
    f.set('vendedor_id', env.getString('vendedor_id') || '')
    f.set('vendedor_nome', env.getString('vendedor_nome') || '')
    f.set('sla_dias', slaDias)
    f.set('enviado_em', base.toISOString())
    f.set('prazo_em', prazo.toISOString())
    f.set('estado', 'aberta')
    f.set('origem', 'envio')
    f.set('motivo', '')
    $app.save(f)

    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', env.getString('vendedor_id') || '')
      ev.set('ator_nome', env.getString('vendedor_nome') || '')
      ev.set('ator_papel', 'sistema')
      ev.set('acao', 'criar_followup')
      ev.set('campo', 'prazo_em')
      ev.set('antes', '')
      ev.set('depois', prazo.toISOString().slice(0, 10))
      ev.set(
        'motivo',
        'Próxima ação criada pelo envio ' + envioId + ' (prazo de ' + slaDias + ' dias)',
      )
      ev.set('versao', env.getInt('documento_versao') || 0)
      ev.set('resultado', 'permitido')
      ev.set('pedido_id_ref', env.getString('pedido_id') || '')
      $app.save(ev)
    } catch (err2) {
      console.error('followup: falha ao registrar auditoria da criação', err2)
    }
  } catch (err) {
    // o envio já está gravado; a ausência aparece na fila como envio sem próxima ação
    console.error('followup: falha ao criar próxima ação do envio', err)
  } finally {
    e.next()
  }
})
