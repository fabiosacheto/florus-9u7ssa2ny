// pocketbase/hooks/trilha_preco.js
// T-F2-006 — Trilha de preço: duas aprovações, exceções e rollback (SPEC-2-003,
// onda 6; CA-2-015/016/018). Decisões do champion (20/10, formulário):
//   D1: 1ª aprovação = quem propõe (gestor OU admin); 2ª aprovação = pessoa DISTINTA
//       do OUTRO papel (Gestor + admin). D2: duas aprovações SEMPRE (sem faixa).
//   D3: exceção de preço/piso: proposta pelo GESTOR, 2ª aprovação só pelo ADMIN
//       (Fábio) — o admin não aprova exceção proposta por ele mesmo.
//   D4: rollback por gestor/admin com motivo — NOVO registro (estado 'rollback',
//       rollback_de) restaurando o preço anterior aprovado; histórico íntegro.
//   D5: sem vigência extra na trilha — o preço aprovado vale até a próxima alteração.
// RN-2.013/AC-011 (CA-2-015): com UMA aprovação só o preço NÃO fica disponível para
//   consumo — o catálogo (e o cálculo de investimento, que lê preco_kg) segue no
//   preço antigo até a 2ª aprovação (prova negativa CP-F2-008).
// RN-2.015/CA-2-018: rollback restaura o preco_antigo do registro vigente revertido;
//   nenhum registro é apagado (trilha íntegra).
// RN-2.016/CA-2-016: exceção exige motivo próprio (mín. 10); aprovação sem alçada é
//   NEGADA com motivo do servidor + evento na auditoria central (fail-closed).
// Fail-closed: o cliente só controla produto_id, preco_novo, motivo, excecao,
//   excecao_motivo e rollback_de — estado, aprovadores, versão e o preço aplicado
//   ao produto são SEMPRE decididos aqui; transição sem acao nomeada é negada.
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks — declarações top-level não são
// visíveis dentro dos callbacks (lição v0.0.122).

// ---------- CREATE: proposta de alteração OU rollback ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'trilha_preco') return e.next()
  const auth = e.auth
  const r = e.record
  const body = e.requestInfo().body || {}
  const motivo = body.motivo || r.getString('motivo') || ''
  const papel = auth ? auth.get('role') || '' : ''

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function registrarEvento(acao, campo, antes, depois, resultado, versaoEv) {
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
      ev.set('pedido_id_ref', r.getString('produto_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivo || '')
      ev.set('versao', versaoEv || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('trilha_preco: falha ao registrar evento', err)
    }
  }

  // fail-closed: só gestor/admin (RLS já limita; re-checar no hook)
  if (papel !== 'gestor' && papel !== 'admin') {
    registrarEvento('negar', 'preco_kg', '', '', 'negado', 1)
    throw new BadRequestError(
      'Sem alçada: somente gestor ou admin propõem alteração ou rollback de preço (D1/RN-2.013).',
    )
  }
  if (!motivo || motivo.length < 10) {
    throw new BadRequestError(
      'Motivo obrigatório (mín. 10 caracteres) — registra quem propôs e por quê (RN-2.013).',
    )
  }

  const ehRollback =
    (body.estado || '') === 'rollback' ||
    (body.rollback_de || r.getString('rollback_de') || '') !== ''

  if (ehRollback) {
    // ---------- ROLLBACK (D4): restaura o preço anterior do registro vigente ----------
    const deId = body.rollback_de || r.getString('rollback_de') || ''
    let orig = null
    try {
      orig = $app.findRecordById('trilha_preco', deId)
    } catch (err) {
      orig = null
    }
    if (!orig || orig.getString('estado') !== 'vigente') {
      registrarEvento('negar', 'rollback_de', deId, '', 'negado', 1)
      throw new BadRequestError(
        'Rollback só sobre alteração VIGENTE — informe rollback_de de um registro vigente (CA-2-018).',
      )
    }
    if (orig.getString('produto_id') !== (body.produto_id || r.getString('produto_id'))) {
      registrarEvento('negar', 'rollback_de', deId, '', 'negado', 1)
      throw new BadRequestError('Rollback deve referenciar um registro do MESMO produto.')
    }
    const precoRest = orig.getFloat('preco_antigo')
    r.set('produto_id', orig.getString('produto_id'))
    r.set('produto_nome', orig.getString('produto_nome'))
    r.set('preco_antigo', orig.getFloat('preco_novo'))
    r.set('preco_novo', precoRest)
    r.set('excecao', false)
    r.set('excecao_motivo', '')
    r.set('estado', 'rollback')
    r.set('aprovador1_id', auth.id)
    r.set('aprovador1_nome', auth.get('name') || auth.get('email') || '')
    r.set('aprovador1_papel', papel)
    r.set('aprovador1_em', new Date().toISOString())
    r.set('rollback_de', deId)
    r.set('versao', orig.getInt('versao') + 1)
    // ==================================================================================
    // T-F5-07 (09/12/2026) — O REGISTRO REVERTIDO NÃO PODE FICAR "vigente".
    //
    // O DEFEITO, medido: o produto 125231 estava em R$ 68,25 no catálogo, e a trilha
    // tinha uma linha "vigente" de R$ 81,11 — valor que ESTE rollback tinha desfeito
    // no mesmo segundo. Duas fontes de preço, dois valores, e nenhuma delas dizia qual
    // valia. É o tipo de divergência que o consultor mandou não somar sem comprovar.
    //
    // POR QUE ACONTECIA: o rollback grava um registro NOVO (estado 'rollback') e aplica
    // o preço antigo no produto, mas NUNCA marcava o registro revertido como desfeito.
    // Ele continuava 'vigente' para sempre.
    //
    // COMO FICA: ao reverter, o registro usado como origem vira 'substituido' e aponta
    // para o registro do rollback (`substituido_por`), preservando o histórico — nada é
    // apagado, e a trilha passa a ter UM vigente só quando de fato há um.
    // ==================================================================================

    // aplicar a restauração no produto (server-side, fora das regras de request)
    let prodAlvo = null
    try {
      const f = $app.findRecordsByFilter(
        'produtos',
        "produto_id = '" + orig.getString('produto_id') + "' && status = 'aprovado'",
        '-versao',
        1,
        0,
      )
      if (f.length > 0) prodAlvo = f[0]
    } catch (err) {
      console.error('trilha_preco: produto não encontrado para rollback', err)
    }
    if (prodAlvo) {
      const antesP = prodAlvo.getFloat('preco_kg')
      prodAlvo.set('preco_kg', precoRest)
      prodAlvo.set('versao', prodAlvo.getInt('versao') + 1)
      $app.save(prodAlvo)
      try {
        const colA = $app.findCollectionByNameOrId('auditoria')
        const evP = new Record(colA)
        evP.set(
          'event_id',
          'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        )
        evP.set('ator_id', auth ? auth.id : '')
        evP.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
        evP.set('ator_papel', papel)
        evP.set('acao', 'alterar_preco')
        evP.set('pedido_id_ref', orig.getString('produto_id'))
        evP.set('campo', 'preco_kg')
        evP.set('antes', String(arred(antesP)))
        evP.set('depois', String(arred(precoRest)))
        evP.set('motivo', motivo)
        evP.set('versao', prodAlvo.getInt('versao'))
        evP.set('resultado', 'permitido')
        $app.save(evP)
      } catch (err) {
        console.error('trilha_preco: falha ao auditar restauração', err)
      }
    }
    const res = e.next()
    // T-F5-07: depois que o rollback existe, o registro revertido sai de "vigente".
    // Fica 'substituido' apontando para este rollback — histórico preservado, e a trilha
    // deixa de afirmar como vigente um preço que o catálogo não pratica.
    try {
      orig.set('estado', 'substituido')
      orig.set('substituido_por', r.id)
      $app.save(orig)
    } catch (err) {
      console.error('trilha_preco: falha ao desmarcar o registro revertido', err)
      throw new BadRequestError(
        'O preço foi restaurado, mas não consegui marcar o registro revertido na trilha. ' +
          'A trilha pode continuar mostrando como vigente um preço desfeito: ' +
          String(err).slice(0, 120),
      )
    }
    registrarEvento(
      'rollback',
      'preco_kg',
      String(arred(orig.getFloat('preco_novo'))),
      String(arred(precoRest)),
      'permitido',
      orig.getInt('versao') + 1,
    )
    return res
  }

  // ---------- PROPOSTA de alteração (1ª aprovação = quem propõe) ----------
  const pid = body.produto_id || r.getString('produto_id') || ''
  const novo = parseFloat(
    String(body.preco_novo ?? r.getString('preco_novo') ?? '').replace(',', '.'),
  )
  if (!pid) {
    throw new BadRequestError('produto_id obrigatório — selecione o produto do catálogo.')
  }
  if (!(novo > 0)) {
    throw new BadRequestError(
      'preco_novo deve ser maior que zero (preço 0 é campo ausente — RN-2.001).',
    )
  }
  let prod = null
  try {
    const f = $app.findRecordsByFilter(
      'produtos',
      "produto_id = '" + pid + "' && status = 'aprovado'",
      '-versao',
      1,
      0,
    )
    if (f.length > 0) prod = f[0]
  } catch (err) {
    console.error('trilha_preco: falha ao ler produto', err)
  }
  if (!prod) {
    registrarEvento('negar', 'produto_id', pid, '', 'negado', 1)
    throw new BadRequestError('Produto não encontrado ou não aprovado no catálogo.')
  }
  const atual = prod.getFloat('preco_kg')
  if (arred(novo) === arred(atual)) {
    throw new BadRequestError(
      'O preço novo é igual ao vigente (R$ ' + arred(atual) + ') — nada a alterar.',
    )
  }
  // sem versões divergentes: só UMA trilha pendente por produto (CP-F2-009)
  try {
    const pend = $app.findRecordsByFilter(
      'trilha_preco',
      "produto_id = '" + pid + "' && estado = 'aguardando_2a_aprovacao'",
      '',
      1,
      0,
    )
    if (pend.length > 0) {
      registrarEvento('negar', 'produto_id', pid, '', 'negado', 1)
      throw new BadRequestError(
        'Já existe alteração de preço aguardando a 2ª aprovação para este produto — conclua ou rejeite-a antes (sem versões divergentes, CP-F2-009).',
      )
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err
    console.error('trilha_preco: falha ao checar trilha pendente', err)
  }
  const excecao = body.excecao === true || body.excecao === 'true' || r.get('excecao') === true
  const excMotivo = body.excecao_motivo || r.getString('excecao_motivo') || ''
  if (excecao) {
    if (papel === 'admin') {
      registrarEvento('negar', 'excecao', '', '', 'negado', 1)
      throw new BadRequestError(
        'Exceção de preço deve ser proposta pelo GESTOR — a 2ª aprovação (admin, Fábio) não pode ser da mesma pessoa (D3/RN-2.016).',
      )
    }
    if (!excMotivo || excMotivo.length < 10) {
      throw new BadRequestError(
        'Exceção exige motivo próprio (mín. 10 caracteres) — o que justifica passar fora da regra (RN-2.016).',
      )
    }
  }

  r.set('produto_id', pid)
  r.set('produto_nome', prod.getString('nome'))
  r.set('preco_antigo', atual)
  r.set('excecao', excecao)
  r.set('excecao_motivo', excecao ? excMotivo : '')
  r.set('estado', 'aguardando_2a_aprovacao')
  r.set('aprovador1_id', auth.id)
  r.set('aprovador1_nome', auth.get('name') || auth.get('email') || '')
  r.set('aprovador1_papel', papel)
  r.set('aprovador1_em', new Date().toISOString())
  r.set('rollback_de', '')
  r.set('versao', 1)

  const res = e.next()
  registrarEvento('criar', 'preco_kg', String(arred(atual)), String(arred(novo)), 'permitido', 1)
  return res
}, 'trilha_preco')

// ---------- UPDATE: aprovar2 / rejeitar (transições nomeadas, fail-closed) ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'trilha_preco') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const body = e.requestInfo().body || {}
  const acao = body.acao || ''
  const motivoAcao = body.motivo || ''
  const papel = auth ? auth.get('role') || '' : ''

  function arred(v) {
    return Math.round(v * 100) / 100
  }
  function registrarEvento(acaoEv, campo, antes, depois, resultado) {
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
      ev.set('acao', acaoEv)
      ev.set('pedido_id_ref', original.getString('produto_id'))
      ev.set('campo', campo)
      ev.set('antes', antes || '')
      ev.set('depois', depois || '')
      ev.set('motivo', motivoAcao || original.getString('motivo') || '')
      ev.set('versao', original.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
    } catch (err) {
      console.error('trilha_preco: falha ao registrar evento', err)
    }
  }

  // fail-closed: campos de identidade SEMPRE voltam ao original — o cliente não
  // altera preço, estado, aprovadores ou exceção por aqui; só a acao nomeada decide.
  r.set('produto_id', original.getString('produto_id'))
  r.set('produto_nome', original.getString('produto_nome'))
  r.set('preco_antigo', original.getFloat('preco_antigo'))
  r.set('preco_novo', original.getFloat('preco_novo'))
  r.set('motivo', original.getString('motivo'))
  r.set('excecao', original.get('excecao'))
  r.set('excecao_motivo', original.getString('excecao_motivo'))
  r.set('rollback_de', original.getString('rollback_de'))
  r.set('aprovador1_id', original.getString('aprovador1_id'))
  r.set('aprovador1_nome', original.getString('aprovador1_nome'))
  r.set('aprovador1_papel', original.getString('aprovador1_papel'))
  r.set('aprovador1_em', original.get('aprovador1_em'))
  r.set('aprovador2_id', original.getString('aprovador2_id'))
  r.set('aprovador2_nome', original.getString('aprovador2_nome'))
  r.set('aprovador2_em', original.get('aprovador2_em'))

  if (acao === 'aprovar2') {
    if (original.getString('estado') !== 'aguardando_2a_aprovacao') {
      registrarEvento('negar', 'estado', original.getString('estado'), 'vigente', 'negado')
      throw new BadRequestError(
        'Só alteração aguardando a 2ª aprovação pode ser aprovada (estado atual: ' +
          original.getString('estado') +
          ').',
      )
    }
    if (papel !== 'gestor' && papel !== 'admin') {
      registrarEvento('negar', 'estado', 'aguardando_2a_aprovacao', 'vigente', 'negado')
      throw new BadRequestError(
        'Sem alçada: somente gestor ou admin aprovam preço (D1/RN-2.013) — negativa registrada na auditoria.',
      )
    }
    if (original.getString('aprovador1_id') === auth.id) {
      registrarEvento('negar', 'aprovador2_id', '', auth.id, 'negado')
      throw new BadRequestError(
        'A 2ª aprovação deve ser de PESSOA DISTINTA da 1ª (AC-011/RN-2.013) — negativa registrada na auditoria.',
      )
    }
    const excecao = original.get('excecao') === true
    if (excecao && papel !== 'admin') {
      registrarEvento('negar', 'excecao', '', '', 'negado')
      throw new BadRequestError(
        'Exceção de preço/piso exige alçada do ADMIN (Fábio) na 2ª aprovação (D3/RN-2.016) — negativa registrada na auditoria.',
      )
    }
    if (!excecao) {
      const exigido = original.getString('aprovador1_papel') === 'gestor' ? 'admin' : 'gestor'
      if (papel !== exigido) {
        registrarEvento('negar', 'aprovador2_papel', '', papel, 'negado')
        throw new BadRequestError(
          'A 2ª aprovação deve ser do papel ' +
            exigido +
            ' (D1: Gestor + admin) — negativa registrada na auditoria.',
        )
      }
    }

    // aplicar o preço no produto (server-side): só agora fica disponível para consumo
    const pid = original.getString('produto_id')
    const precoFinal = original.getFloat('preco_novo')
    let prodAlvo = null
    try {
      const f = $app.findRecordsByFilter(
        'produtos',
        "produto_id = '" + pid + "' && status = 'aprovado'",
        '-versao',
        1,
        0,
      )
      if (f.length > 0) prodAlvo = f[0]
    } catch (err) {
      console.error('trilha_preco: produto não encontrado ao aprovar', err)
    }
    if (prodAlvo) {
      const antesP = prodAlvo.getFloat('preco_kg')
      prodAlvo.set('preco_kg', precoFinal)
      prodAlvo.set('versao', prodAlvo.getInt('versao') + 1)
      $app.save(prodAlvo)
      try {
        const colA = $app.findCollectionByNameOrId('auditoria')
        const evP = new Record(colA)
        evP.set(
          'event_id',
          'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        )
        evP.set('ator_id', auth ? auth.id : '')
        evP.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
        evP.set('ator_papel', papel)
        evP.set('acao', 'alterar_preco')
        evP.set('pedido_id_ref', pid)
        evP.set('campo', 'preco_kg')
        evP.set('antes', String(arred(antesP)))
        evP.set('depois', String(arred(precoFinal)))
        evP.set('motivo', original.getString('motivo'))
        evP.set('versao', prodAlvo.getInt('versao'))
        evP.set('resultado', 'permitido')
        $app.save(evP)
      } catch (err) {
        console.error('trilha_preco: falha ao auditar alteração de preço', err)
      }
    }

    r.set('estado', 'vigente')
    r.set('aprovador2_id', auth.id)
    r.set('aprovador2_nome', auth.get('name') || auth.get('email') || '')
    r.set('aprovador2_em', new Date().toISOString())
    // T-F2-008 (CA-2-022): zero vigentes duplicadas — o vigente ANTERIOR do mesmo
    // produto vira 'substituido' apontando para o novo (trilha íntegra, histórico preservado)
    try {
      const vigentesAnteriores = $app.findRecordsByFilter(
        'trilha_preco',
        "produto_id = '" +
          original.getString('produto_id') +
          "' && estado = 'vigente' && id != '" +
          original.id +
          "'",
        '-created',
        50,
        0,
      )
      for (const antigo of vigentesAnteriores) {
        antigo.set('estado', 'substituido')
        antigo.set('substituido_por', original.id)
        $app.save(antigo)
      }
    } catch (err) {
      console.error('trilha_preco: falha ao desmarcar vigentes anteriores', err)
    }
    const res = e.next()
    registrarEvento('aprovar_preco', 'estado', 'aguardando_2a_aprovacao', 'vigente', 'permitido')
    return res
  }

  if (acao === 'rejeitar') {
    if (original.getString('estado') !== 'aguardando_2a_aprovacao') {
      registrarEvento('negar', 'estado', original.getString('estado'), 'rejeitado', 'negado')
      throw new BadRequestError('Só alteração aguardando 2ª aprovação pode ser rejeitada.')
    }
    if (papel !== 'gestor' && papel !== 'admin') {
      registrarEvento('negar', 'estado', 'aguardando_2a_aprovacao', 'rejeitado', 'negado')
      throw new BadRequestError('Sem alçada para rejeitar alteração de preço (D1).')
    }
    if (!motivoAcao || motivoAcao.length < 10) {
      throw new BadRequestError('Rejeição exige motivo (mín. 10 caracteres) — fica na auditoria.')
    }
    r.set('estado', 'rejeitado')
    const res = e.next()
    registrarEvento('rejeitar', 'estado', 'aguardando_2a_aprovacao', 'rejeitado', 'permitido')
    return res
  }

  // sem acao nomeada → negado (fail-closed)
  registrarEvento('negar', 'acao', '', acao || '(vazio)', 'negado')
  throw new BadRequestError(
    'Ação não permitida — use acao=aprovar2 ou acao=rejeitar (fail-closed, RN-2.016).',
  )
}, 'trilha_preco')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'trilha_preco') return e.next()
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
    ev.set('pedido_id_ref', e.record.getString('produto_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('trilha_preco: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Registros da trilha de preço não podem ser excluídos (retenção) — o histórico é íntegro (RN-2.015).',
  )
}, 'trilha_preco')
