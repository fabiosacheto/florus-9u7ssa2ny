// pocketbase/hooks/handoff_config.js
// T-F4-006 (SPEC-4-003, onda 6) — OS PARÂMETROS DO ATRASO DO ENCAMINHAMENTO.
//
// AS RESPOSTAS DO CHAMPION (05/12/2026):
//   escala para GESTOR + DONO DA ÁREA · escalonamento 1 dia depois do prazo ·
//   expira 3 dias depois do prazo · prazo único de 5 dias · reabre gestor/admin e o dono da área.
//
// POR QUE PARÂMETRO E NÃO NÚMERO CRAVADO: a lição do SLA do follow-up (T-F4-001) — ele perguntou
// "posso escolher agora e mudar depois?"; a resposta é sim, com motivo e registro na Trilha, e a
// troca NÃO reescreve o que já aconteceu (o `prazo_em` de cada encaminhamento é congelado no envio).
//
// UM HOOK POR ARQUIVO: este cuida só da configuração. O atraso/escalada/reabertura fica em
// `handoff_atraso.js` e o histórico em `handoff_historico.js` — arquivo grande trunca ao publicar.
//
// TUDO INLINE dentro do handler: função no topo do arquivo já quebrou na T-F4-003.

routerAdd('GET', '/handoff-config', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const veTudo = papel === 'gestor' || papel === 'admin'

  const cfg = {
    prazo_padrao_dias: 5,
    escalar_apos_dias: 1,
    expirar_apos_dias: 3,
    escalar_para: 'gestor_dono',
    quem_reabre: 'gestor_area',
    atualizado_por: '',
    atualizado_em: '',
    motivo: '',
  }
  try {
    const c = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
    cfg.prazo_padrao_dias = c.getInt('prazo_padrao_dias') || 5
    cfg.escalar_apos_dias = c.getInt('escalar_apos_dias')
    cfg.expirar_apos_dias = c.getInt('expirar_apos_dias') || 3
    cfg.escalar_para = c.getString('escalar_para') || 'gestor_dono'
    cfg.quem_reabre = c.getString('quem_reabre') || 'gestor_area'
    cfg.atualizado_por = c.getString('atualizado_por') || ''
    cfg.atualizado_em = String(c.getString('atualizado_em') || '')
    cfg.motivo = c.getString('motivo') || ''
  } catch (_) {
    // sem configuração gravada valem os padrões acima, que são as respostas dele
  }

  return e.json(200, { config: cfg, pode_configurar: veTudo })
})

routerAdd('POST', '/handoff/configurar', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''

  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  let al = null
  try {
    al = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'configurar_handoff')
  } catch (_) {
    al = null
  }
  if (!al) {
    return e.json(403, { error: 'Esta configuração não tem alçada cadastrada (fail-closed).' })
  }
  const minimo = al.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    return e.json(403, {
      error: 'Prazo, escalada e expiração do encaminhamento são do gestor (ou admin).',
    })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const motivo = String(body.motivo || '').trim()
  if (motivo.length < 10) {
    return e.json(400, {
      error: 'Para mudar o prazo ou a escalada, escreva o motivo (mínimo 10 caracteres).',
    })
  }

  const prazo = Number(body.prazo_padrao_dias)
  const escalar = Number(body.escalar_apos_dias)
  const expirar = Number(body.expirar_apos_dias)
  const escalarPara = String(body.escalar_para || '').trim()
  const quemReabre = String(body.quem_reabre || '').trim()

  if (!(prazo >= 1 && prazo <= 365)) {
    return e.json(400, { error: 'O prazo padrão tem de ficar entre 1 e 365 dias.' })
  }
  if (!(escalar >= 0 && escalar <= 60)) {
    return e.json(400, { error: 'A escalada tem de ficar entre 0 e 60 dias depois do prazo.' })
  }
  if (!(expirar >= 1 && expirar <= 120)) {
    return e.json(400, { error: 'O tempo até expirar tem de ficar entre 1 e 120 dias.' })
  }
  if (expirar <= escalar) {
    return e.json(400, {
      error:
        'O encaminhamento tem de escalar ANTES de expirar: o tempo até expirar (' +
        expirar +
        ' dias) precisa ser maior que a escalada (' +
        escalar +
        ' dias).',
    })
  }
  if (['gestor', 'gestor_dono', 'dono'].indexOf(escalarPara) < 0) {
    return e.json(400, { error: 'Escolha para quem escala: gestor, gestor + dono, ou só o dono.' })
  }
  if (['gestor', 'gestor_area', 'area'].indexOf(quemReabre) < 0) {
    return e.json(400, { error: 'Escolha quem reabre: gestor, gestor + dono da área, ou a área.' })
  }

  let c = null
  try {
    c = $app.findFirstRecordByData('config_handoff', 'chave', 'handoff')
  } catch (_) {
    c = null
  }
  const antes = c
    ? (c.getInt('prazo_padrao_dias') || 0) +
      'd / escala ' +
      c.getInt('escalar_apos_dias') +
      'd / expira ' +
      (c.getInt('expirar_apos_dias') || 0) +
      'd / ' +
      c.getString('escalar_para') +
      ' / ' +
      c.getString('quem_reabre')
    : '(sem configuração gravada)'
  if (!c) {
    const col = $app.findCollectionByNameOrId('config_handoff')
    c = new Record(col)
    c.set('chave', 'handoff')
  }
  c.set('prazo_padrao_dias', prazo)
  c.set('escalar_apos_dias', escalar)
  c.set('expirar_apos_dias', expirar)
  c.set('escalar_para', escalarPara)
  c.set('quem_reabre', quemReabre)
  c.set('atualizado_por', atorNome)
  c.set('atualizado_em', new Date().toISOString())
  c.set('motivo', motivo)
  try {
    $app.save(c)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível salvar a configuração. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'configurar_handoff')
    ev.set('campo', 'prazo_escalonamento')
    ev.set('antes', antes)
    ev.set(
      'depois',
      prazo +
        'd / escala ' +
        escalar +
        'd / expira ' +
        expirar +
        'd / ' +
        escalarPara +
        ' / ' +
        quemReabre,
    )
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('handoff_config: falha na Trilha: ' + String(err))
  }

  return e.json(200, {
    ok: true,
    config: {
      prazo_padrao_dias: prazo,
      escalar_apos_dias: escalar,
      expirar_apos_dias: expirar,
      escalar_para: escalarPara,
      quem_reabre: quemReabre,
    },
    mensagem:
      'Configuração registrada: prazo ' +
      prazo +
      ' dias, escalada ' +
      escalar +
      ' dia(s) depois do prazo e expiração ' +
      expirar +
      ' dia(s) depois do prazo.',
  })
})
