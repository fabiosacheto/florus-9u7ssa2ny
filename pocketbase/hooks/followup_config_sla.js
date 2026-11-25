// pocketbase/hooks/followup_config_sla.js
// T-F4-001 (SPEC-4-001) — SLA do follow-up: alteração com alçada, motivo e trilha.
//
// UM HOOK POR ARQUIVO (regra do runtime): a alteração de SLA passava sem alçada e sem trilha
// porque havia dois hooks no mesmo arquivo e só o primeiro era carregado.
//
// REGRAS (servidor decide, a tela não):
//   • fail-closed: sem linha `configurar_sla` na matriz, NEGADO;
//   • papel abaixo do mínimo (vendedor) → NEGADO com motivo;
//   • motivo >= 10 obrigatório: número não muda em silêncio;
//   • a troca grava de→para, autor, papel e motivo na trilha (decisão do champion 26/11:
//     o SLA é configurável e a troca fica visível).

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

  function registrar(resultado, motivoEv) {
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
      ev.set('acao', 'configurar_sla')
      ev.set('campo', 'sla_dias')
      ev.set('antes', String(antes))
      ev.set('depois', String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado)
      ev.set('pedido_id_ref', '')
      $app.save(ev)
    } catch (err) {
      console.error('followup: falha ao registrar auditoria do SLA', err)
    }
  }

  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'configurar_sla')
  } catch (_) {
    alcada = null
  }

  if (!alcada) {
    registrar('negado', 'Ação sem alçada cadastrada (fail-closed)')
    throw new ForbiddenError(
      'Alterar o prazo não é permitido: a ação "configurar_sla" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('negado', 'Papel abaixo da alçada mínima')
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite alterar o prazo do follow-up. Mínimo: ' +
        minimo +
        '.',
    )
  }

  if (motivo.length < 10) {
    registrar('negado', 'Alteração de prazo sem motivo (mín. 10) — negada')
    throw new BadRequestError(
      'Alterar o prazo exige motivo de pelo menos 10 caracteres — ele fica registrado na Trilha.',
    )
  }
  if (depois < 1 || depois > 365) {
    throw new BadRequestError('O prazo precisa ser um número de dias entre 1 e 365.')
  }
  if (String(r.getString('chave')) !== 'followup') {
    throw new BadRequestError('Registro de configuração inválido.')
  }

  r.set('atualizado_por', auth ? auth.get('name') || auth.get('email') || '' : '')
  r.set('atualizado_em', new Date().toISOString())
  r.set('motivo', motivo)

  const res = e.next()
  registrar('permitido', 'Prazo alterado: ' + antes + ' → ' + depois + ' dias · ' + motivo)
  return res
}, 'config_followup')
