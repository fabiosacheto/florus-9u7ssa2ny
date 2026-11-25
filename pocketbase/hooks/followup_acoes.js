// pocketbase/hooks/followup_acoes.js
// T-F4-001 (SPEC-4-001) — RECUPERAÇÃO: criar à mão a próxima ação de um envio que ficou sem ela.
//
// UM HOOK POR ARQUIVO (regra do runtime, lição v0.0.146/147 e de novo nesta task): quando o
// arquivo tinha dois hooks, o segundo simplesmente não era carregado. Por isso a configuração
// do SLA vive em followup_config_sla.js e este arquivo tem UM hook só.
//
// REGRAS (servidor decide, a tela não):
//   • fail-closed: sem linha `criar_followup_manual` na matriz, NEGADO;
//   • papel abaixo do mínimo (vendedor) → NEGADO;
//   • motivo >= 10 obrigatório — criação manual é exceção, e exceção tem motivo;
//   • só envio existente e ainda `enviado` (aguardando desfecho) precisa de próxima ação;
//   • um envio, uma próxima ação: duplicata é NEGADA com o número da existente;
//   • os dados vêm do ENVIO, nunca digitados à mão.

onRecordCreateRequest((e) => {
  if (e.collection.name !== 'followups') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const motivo = String(body.motivo || '').trim()

  function registrar(resultado, motivoEv, depois) {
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
      ev.set('acao', 'criar_followup_manual')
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
    registrar('negado', 'Ação sem alçada cadastrada (fail-closed)', '')
    throw new ForbiddenError(
      'Criar próxima ação manualmente não é permitido: a ação "criar_followup_manual" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('negado', 'Papel abaixo da alçada mínima', '')
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite criar próxima ação manualmente. Mínimo: ' +
        minimo +
        '.',
    )
  }

  if (motivo.length < 10) {
    registrar('negado', 'Criação manual sem motivo (mín. 10) — negada', '')
    throw new BadRequestError(
      'Criar a próxima ação à mão exige motivo de pelo menos 10 caracteres — ele fica na Trilha.',
    )
  }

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
    registrar('negado', 'Envio já tem próxima ação (' + jaTem.getString('followup_id') + ')', '')
    throw new BadRequestError(
      'Este envio já tem próxima ação (' +
        jaTem.getString('followup_id') +
        '). Nenhum registro duplicado foi criado.',
    )
  }

  const texto = String(r.getString('proxima_acao') || '').trim()
  if (texto.length < 5) {
    throw new BadRequestError('Descreva o que acontece agora (a próxima ação).')
  }

  // o resto vem do ENVIO, nunca digitado à mão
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
  r.set('followup_id', 'FU-' + ano + '-' + String(seq + 1).padStart(4, '0'))

  const res = e.next()
  registrar('permitido', motivo, texto)
  return res
}, 'followups')
