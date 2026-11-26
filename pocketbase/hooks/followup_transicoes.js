// pocketbase/hooks/followup_transicoes.js
// T-F4-002 (SPEC-4-001, onda 2) — as quatro transições da oportunidade, todas com motivo,
// alçada e evento na Trilha:
//     adiar      → muda a data combinada (motivo + nova data obrigatórios)
//     concluir   → a ação foi feita (tira da fila no caminho normal)
//     encerrar   → não vai acontecer (sai da fila, NÃO é apagado)
//     reabrir    → volta para a fila, com o histórico anterior inteiro preservado
//
// UM HOOK POR ARQUIVO (lição da T-F4-001: com dois hooks no mesmo arquivo só o primeiro carrega).
//
// REGRA DA FASE (escopo, dita pelo champion): o follow-up NÃO envia mensagem, NÃO negocia,
// NÃO desqualifica e NÃO fecha sozinho. Aqui o VENDEDOR registra o que fez — nenhuma mensagem
// sai deste arquivo, e não existe ação de "enviar", "negociar" ou "fechar proposta".
//
// ALÇADA: vendedor dono da oportunidade + gestor/admin (decisão do champion 26/11). Cada
// transição tem sua linha na matriz e é NEGADA se a linha não existir (fail-closed).
//
// HISTÓRICO: nada é reescrito. A coleção guarda a ÚLTIMA transição; o histórico completo
// (quantas vezes adiou, quanto tempo ficou parada, quem encerrou) vive na TRILHA, append-only.
// Reabrir não apaga nada — só devolve o estado para `aberta`.

onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'followups') return e.next()

  const auth = e.auth
  const r = e.record
  const original = r.original()
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const acao = String(body.acao || '').trim()

  const ACOES = ['adiar', 'concluir', 'encerrar', 'reabrir']
  const MAPA = {
    adiar: 'adiar_followup',
    concluir: 'concluir_followup',
    encerrar: 'encerrar_followup',
    reabrir: 'reabrir_followup',
  }

  // Ação desconhecida é NEGADA — sem editor livre de campo por API (lição T-F3-008:
  // ação desconhecida respondendo 200 era fail-open).
  if (ACOES.indexOf(acao) < 0) {
    throw new BadRequestError(
      'A ação "' +
        (acao || 'sem ação') +
        '" não existe nesta etapa do sistema — nada foi alterado. As ações válidas para a ' +
        'oportunidade são: ' +
        ACOES.join(', ') +
        '. Se você chegou aqui por um botão da tela, ele está desatualizado: recarregue a página.',
    )
  }
  const acaoAlcada = MAPA[acao]
  const atorNome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const atorId = auth ? auth.id : ''

  function registrar(campo, antes, depois, motivoEv, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', atorId)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', acaoAlcada)
      ev.set('campo', campo)
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado || 'permitido')
      ev.set('pedido_id_ref', r.getString('pedido_id') || '')
      // a referência da OPORTUNIDADE, não só do pedido: um pedido pode ter mais de uma
      // oportunidade, e o histórico tem de ser de uma só (defeito achado pelo champion 26/11)
      ev.set('followup_id_ref', r.id || r.getString('followup_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('followup: falha ao registrar auditoria da transição', acao, err)
    }
  }

  // ---------- 1. alçada, fail-closed ----------
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', acaoAlcada)
  } catch (_) {
    alcada = null
  }
  if (!alcada) {
    registrar('acao', '', acaoAlcada, 'Ação sem alçada cadastrada (fail-closed)', 'negado')
    throw new ForbiddenError(
      'Não é possível "' +
        acao +
        '": a ação "' +
        acaoAlcada +
        '" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('papel', papel, minimo, 'Papel abaixo da alçada mínima', 'negado')
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite "' +
        acao +
        '" nesta oportunidade. Mínimo: ' +
        minimo +
        '.',
    )
  }

  // ---------- 2. posse: vendedor só age na própria oportunidade ----------
  const dono = original.getString('vendedor_id')
  if (papel === 'vendedor' && dono && dono !== atorId) {
    registrar('vendedor_id', dono, atorId, 'Vendedor não é dono da oportunidade', 'negado')
    throw new ForbiddenError(
      'Você só pode cuidar das suas próprias oportunidades. Esta é de outro vendedor.',
    )
  }

  // ---------- 3. regras por ação ----------
  const estadoAntes = original.getString('estado')
  const motivo = String(body.motivo || '').trim()
  const agora = new Date()
  const agoraIso = agora.toISOString()

  function exigirMotivo(nomeAcao) {
    if (motivo.length < 10) {
      registrar(
        'motivo',
        '',
        '',
        'Tentativa de ' + nomeAcao + ' sem motivo (mín. 10) — negada',
        'negado',
      )
      throw new BadRequestError(
        'Para ' +
          nomeAcao +
          ' é preciso escrever o motivo, com pelo menos 10 caracteres — ele fica registrado na Trilha.',
      )
    }
  }

  // variáveis do evento de sucesso (preenchidas em cada ação)
  let campo = 'estado'
  let antesEv = estadoAntes
  let depoisEv = estadoAntes
  let motivoEv = motivo

  if (acao === 'adiar') {
    if (estadoAntes !== 'aberta') {
      throw new BadRequestError(
        'Só uma oportunidade aberta pode ser adiada (esta está ' + estadoAntes + ').',
      )
    }
    exigirMotivo('adiar')
    const novaData = String(body.nova_data || '').trim()
    if (!novaData) throw new BadRequestError('Informe a nova data combinada com o cliente.')
    const d = new Date(novaData.length <= 10 ? novaData + 'T23:59:59' : novaData)
    if (isNaN(d.getTime())) throw new BadRequestError('A nova data não é uma data válida.')
    const prazoAntes = String(original.getString('prazo_em') || '')
    const antesD = new Date(prazoAntes.replace(' ', 'T'))
    if (!isNaN(antesD.getTime()) && d.getTime() <= antesD.getTime()) {
      throw new BadRequestError(
        'A nova data precisa ser posterior ao prazo atual (' +
          prazoAntes.slice(0, 10) +
          '). Para marcar a ação como feita, use Concluir.',
      )
    }
    r.set('prazo_em', d.toISOString())
    r.set('adiamentos', (original.getInt('adiamentos') || 0) + 1)
    r.set('estado', 'aberta')
    campo = 'prazo_em'
    antesEv = prazoAntes.slice(0, 10)
    depoisEv = d.toISOString().slice(0, 10)
  } else if (acao === 'concluir') {
    if (estadoAntes !== 'aberta') {
      throw new BadRequestError(
        'Só uma oportunidade aberta pode ser concluída (esta está ' + estadoAntes + ').',
      )
    }
    r.set('estado', 'concluida')
    r.set('concluido_em', agoraIso)
    campo = 'estado'
    antesEv = estadoAntes
    depoisEv = 'concluida'
  } else if (acao === 'encerrar') {
    if (estadoAntes !== 'aberta') {
      throw new BadRequestError(
        'Só uma oportunidade aberta pode ser encerrada (esta está ' + estadoAntes + ').',
      )
    }
    exigirMotivo('encerrar')
    r.set('estado', 'encerrada')
    r.set('encerrado_em', agoraIso)
    campo = 'estado'
    antesEv = estadoAntes
    depoisEv = 'encerrada'
  } else if (acao === 'reabrir') {
    if (estadoAntes !== 'encerrada' && estadoAntes !== 'concluida') {
      throw new BadRequestError(
        'Só uma oportunidade encerrada ou concluída pode ser reaberta (esta está ' +
          estadoAntes +
          ').',
      )
    }
    exigirMotivo('reabrir')
    r.set('estado', 'aberta')
    campo = 'estado'
    antesEv = estadoAntes
    depoisEv = 'aberta'
  }

  // carimbos comuns (as quatro transições deixam registro de quem, quando e por quê)
  r.set('motivo_ultima_transicao', motivo)
  r.set('ultima_transicao_em', agoraIso)
  r.set('ultima_transicao_por', atorNome)

  // guarda os valores do evento ANTES do e.next() (o registro é revalidado no save)
  const res = e.next()

  // evento de sucesso, DEPOIS do commit (nunca evento "permitido" órfão — lição T-F1-009)
  registrar(
    campo,
    antesEv,
    depoisEv,
    motivoEv ||
      (acao === 'concluir'
        ? 'Ação concluída pelo vendedor'
        : acao === 'adiar'
          ? 'Prazo adiado'
          : acao === 'encerrar'
            ? 'Oportunidade encerrada'
            : 'Oportunidade reaberta'),
    'permitido',
  )
  return res
}, 'followups')
