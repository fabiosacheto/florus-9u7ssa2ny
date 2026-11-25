// pocketbase/hooks/followup_acoes.js
// T-F4-001 (SPEC-4-001) — as duas ações humanas da onda 1, ambas fail-closed e auditadas:
//   1. configurar o SLA padrão (gestor/admin, motivo >= 10, troca registrada de→para);
//   2. criar à mão a próxima ação de um envio que ficou sem ela (recuperação nomeada).
//
// Não existe aqui envio de mensagem, negociação, desqualificação nem fechamento — o follow-up
// ORGANIZA e registra (regra da fase). O que fecha uma oportunidade é a T-F4-002, com motivo.
//
// LIÇÃO JSVM: lógica INLINE nos callbacks; campos da auditoria conferidos no schema
// (`event_id`, `antes`, `depois`, `ator_papel`, `pedido_id_ref`) — nome inventado derruba com 500.

// ==================== 1. SLA: UPDATE em `config_followup` ====================
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'config_followup') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const motivo = String(body.motivo || '').trim()
  const original = r.original()
  const antes = original.getInt('sla_dias') || 0
  const depois = r.getInt('sla_dias') || 0

  function registrar(acao, resultado, motivoEv, antesVal, depoisVal) {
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
      ev.set('acao', acao)
      ev.set('campo', 'sla_dias')
      ev.set('antes', String(antesVal === undefined || antesVal === null ? '' : antesVal))
      ev.set('depois', String(depoisVal === undefined || depoisVal === null ? '' : depoisVal))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado)
      ev.set('pedido_id_ref', '')
      $app.save(ev)
    } catch (err) {
      console.error('followup: falha ao registrar auditoria do SLA', err)
    }
  }

  // fail-closed: sem linha de alçada, a alteração é negada
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'configurar_sla')
  } catch (_) {
    alcada = null
  }
  if (!alcada) {
    registrar('configurar_sla', 'negado', 'Ação sem alçada cadastrada (fail-closed)', antes, depois)
    throw new ForbiddenError(
      'Alterar o SLA não é permitido: a ação "configurar_sla" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('configurar_sla', 'negado', 'Papel abaixo da alçada mínima', antes, depois)
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite alterar o SLA do follow-up. Mínimo: ' +
        minimo +
        '.',
    )
  }

  // motivo é obrigatório: número não muda em silêncio
  if (motivo.length < 10) {
    registrar(
      'configurar_sla',
      'negado',
      'Alteração de SLA sem motivo (mín. 10) — negada',
      antes,
      depois,
    )
    throw new BadRequestError(
      'Alterar o SLA exige motivo de pelo menos 10 caracteres — ele fica registrado na trilha.',
    )
  }

  // só o número do SLA muda por aqui (a semente e a chave são da migration)
  if (depois < 1 || depois > 365) {
    throw new BadRequestError('O SLA precisa ser um número de dias entre 1 e 365.')
  }
  if (String(r.getString('chave')) !== 'followup') {
    throw new BadRequestError('Registro de configuração inválido.')
  }
  r.set('atualizado_por', auth ? auth.get('name') || auth.get('email') || '' : '')
  r.set('atualizado_em', new Date().toISOString())
  r.set('motivo', motivo)

  const res = e.next()
  registrar(
    'configurar_sla',
    'permitido',
    'SLA alterado: ' + antes + ' → ' + depois + ' dias · ' + motivo,
    antes,
    depois,
  )
  return res
}, 'config_followup')

// ============ 2. recuperação: CREATE manual de `followups` (envio sem próxima ação) ============
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'followups') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const motivo = String(body.motivo || '').trim()

  function registrar(acao, resultado, motivoEv, depois) {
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
      ev.set('acao', acao)
      ev.set('campo', 'proxima_acao')
      ev.set('antes', '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado)
      ev.set('pedido_id_ref', r.getString('pedido_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('followup: falha ao registrar auditoria da criação manual', err)
    }
  }

  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'criar_followup_manual')
  } catch (_) {
    alcada = null
  }
  if (!alcada) {
    registrar('criar_followup_manual', 'negado', 'Ação sem alçada cadastrada (fail-closed)', '')
    throw new ForbiddenError(
      'Criar próxima ação manualmente não é permitido: a ação "criar_followup_manual" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('criar_followup_manual', 'negado', 'Papel abaixo da alçada mínima', '')
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite criar próxima ação manualmente. Mínimo: ' +
        minimo +
        '.',
    )
  }

  if (motivo.length < 10) {
    registrar('criar_followup_manual', 'negado', 'Criação manual sem motivo (mín. 10) — negada', '')
    throw new BadRequestError(
      'Criar a próxima ação à mão exige motivo de pelo menos 10 caracteres — ele fica na trilha.',
    )
  }

  // precisa apontar para um envio que existe e que está sem próxima ação
  const envioId = String(r.getString('envio_id') || '').trim()
  if (!envioId) throw new BadRequestError('Informe o envio que ficou sem próxima ação.')
  let env = null
  try {
    env = $app.findFirstRecordByData('envios', 'envio_id', envioId)
  } catch (_) {
    env = null
  }
  if (!env) throw new BadRequestError('Envio não encontrado: ' + envioId + '.')
  if (env.getString('estado') !== 'enviado') {
    throw new BadRequestError(
      'Só um envio aguardando desfecho precisa de próxima ação (este está em "' +
        env.getString('estado') +
        '").',
    )
  }
  let jaTem = null
  try {
    jaTem = $app.findFirstRecordByData('followups', 'envio_id', envioId)
  } catch (_) {
    jaTem = null
  }
  if (jaTem) {
    registrar(
      'criar_followup_manual',
      'negado',
      'Envio já tem próxima ação (' + jaTem.getString('followup_id') + ')',
      '',
    )
    throw new BadRequestError(
      'Este envio já tem próxima ação (' +
        jaTem.getString('followup_id') +
        '). Nenhum registro duplicado foi criado.',
    )
  }

  // o resto do registro vem do ENVIO, nunca digitado à mão
  r.set('pedido_id', env.getString('pedido_id') || '')
  r.set('cliente_nome', env.getString('cliente_nome') || '')
  r.set('documento_id', env.getString('documento_id') || '')
  r.set('documento_versao', env.getInt('documento_versao') || 0)
  r.set('canal', env.getString('canal') || '')
  r.set('destinatario', env.getString('destinatario') || '')
  r.set('vendedor_id', env.getString('vendedor_id') || '')
  r.set('vendedor_nome', env.getString('vendedor_nome') || '')
  r.set('origem', 'manual')
  r.set('motivo', motivo)
  r.set('estado', 'aberta')

  // prazo: SLA vigente, gravado no registro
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
  r.set('sla_dias', slaDias)
  r.set('enviado_em', base.toISOString())
  r.set('prazo_em', prazo.toISOString())

  if (String(r.getString('proxima_acao') || '').trim().length < 5) {
    throw new BadRequestError('Descreva o que acontece agora (a próxima ação).')
  }

  // número gerado no servidor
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
  r.set('followup_id', prefixo + String(seq + 1).padStart(4, '0'))

  const res = e.next()
  registrar('criar_followup_manual', 'permitido', motivo, r.getString('proxima_acao'))
  return res
}, 'followups')
