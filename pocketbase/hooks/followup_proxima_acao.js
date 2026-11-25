// pocketbase/hooks/followup_proxima_acao.js
// T-F4-001 (SPEC-4-001, onda 1) — a PRÓXIMA AÇÃO nasce do envio registrado (CA-4-001).
//
// REGRA DA FASE (escopo): o follow-up NÃO envia mensagem, NÃO negocia, NÃO desqualifica e
// NÃO fecha sozinho. Ele diz o que acontece agora, quem faz e até quando. Na criação ele
// apenas REGISTRA — nenhuma mensagem sai daqui.
//
// POR QUE `onRecordAfterCreateSuccess` E NÃO `onRecordCreateRequest`:
//   o hook do envio (registro_envios.js) já é request hook e recusa/valida o registro antes
//   de gravar. Este hook roda DEPOIS do commit: se a próxima ação falhar por qualquer motivo,
//   o envio (ato consumado do vendedor) permanece, e a pendência aparece na fila como
//   "envio sem próxima ação" — que é exatamente o cenário de recuperação da SPEC, com
//   criação manual auditada por gestor/admin. Perder o envio para garantir o follow-up seria
//   inverter a prioridade: o envio é o fato, o follow-up é o acompanhamento.
//
// IDEMPOTÊNCIA: índice único em `followups.envio_id` + checagem antes de gravar. Um envio,
// uma próxima ação; nenhuma duplicação em reprocessamento.
//
// LIÇÃO JSVM: toda a lógica INLINE no callback — declaração de topo não é visível aqui.

onRecordAfterCreateSuccess((e) => {
  if (e.collection.name !== 'envios') return e.next()

  try {
    const env = e.record
    const envioId = env.getString('envio_id')
    if (!envioId) return e.next()

    // Só envio que está AGUARDANDO desfecho ganha próxima ação. Envio que nasce
    // confirmado ou falhou já tem seu estado na Fase 3 — não entra na fila.
    if (env.getString('estado') !== 'enviado') return e.next()

    // idempotência: um follow-up por envio
    let jaExiste = null
    try {
      jaExiste = $app.findFirstRecordByData('followups', 'envio_id', envioId)
    } catch (_) {
      jaExiste = null
    }
    if (jaExiste) return e.next()

    // SLA vigente agora, GRAVADO no registro: mudar o SLA depois não reescreve o passado.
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

    // número do follow-up, gerado no servidor
    const ano = new Date().getFullYear()
    const prefixo = 'FU-' + ano + '-'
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
    f.set('followup_id', prefixo + String(seq + 1).padStart(4, '0'))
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

    // trilha: a próxima ação nasceu, referenciando o pedido (padrão da v0.0.219 — evento de
    // envio sem pedido_id_ref ficava invisível na Trilha filtrada por pedido)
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
        'Próxima ação criada pelo envio ' + envioId + ' (SLA de ' + slaDias + ' dias)',
      )
      ev.set('versao', env.getInt('documento_versao') || 0)
      ev.set('resultado', 'permitido')
      ev.set('pedido_id_ref', env.getString('pedido_id') || '')
      $app.save(ev)
    } catch (err2) {
      console.error('followup: falha ao registrar auditoria da criação', err2)
    }
  } catch (err) {
    // Não derruba o envio (já gravado). A ausência aparece na fila como envio sem próxima
    // ação, que a tela destaca para recuperação manual.
    console.error('followup: falha ao criar próxima ação do envio', err)
  }

  return e.next()
}, 'envios')
