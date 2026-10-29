// pocketbase/hooks/validacao_conteudos.js
// T-F3-001 — Validação, versionamento e auditoria do conteúdo aprovado (SPEC-3-001).
// RN-3.001: campo mínimo ausente (título, corpo) → pendente_aprovacao com pendência
//           nomeada; bloco NUNCA é aprovado incompleto e nunca é visível ao vendedor.
// RN-3.002: sem fonte ou vigência vencida → pendência explícita (fonte_nao_declarada /
//           vigencia_vencida); a última versão aprovada anterior permanece válida.
// RN-3.003: mesmo tipo+bloco com versão vigente → duplicidade BLOQUEADA; o caminho é
//           substituição: criar nova versão informando `versao_anterior` (trilha).
// RN-3.004: exclusão bloqueada (deleteRule null) — bloco sai por substituição.
// Aprovação exige motivo (mín. 10) e registra ator, data, versão e resultado na auditoria.
// Versionamento (padrão Fase 1): cada versão é um REGISTRO próprio; ao aprovar a nova
// versão, a anterior é marcada "Substituído pelo conteúdo X" (substituido_por) — nada é
// apagado e a versão aprovada vigente só troca quando a nova é aprovada (CA-3-003).
// ATENÇÃO JSVM: toda a lógica fica INLINE nos callbacks — declarações de nível superior
// não são visíveis dentro deles (lição T-F1-007 / v0.0.92 / v0.0.146).

// ---------- CREATE: conteudo_id, pendências, duplicidade e versão ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'conteudos') return e.next()
  const auth = e.auth
  const r = e.record
  const motivo = e.requestInfo().body?.motivo || ''

  // conteudo_id único e sequencial por tipo (PROP-0001 / FOLD-0001)
  let cid = r.getString('conteudo_id')
  if (!cid) {
    const tipoNovo = r.getString('tipo') || 'proposta'
    const prefixo = tipoNovo === 'folder' ? 'FOLD-' : 'PROP-'
    let maxSeq = 0
    try {
      const todos = $app.findRecordsByFilter('conteudos', "tipo = '" + tipoNovo + "'", '', 500, 0)
      for (const t of todos) {
        const s = t.getString('conteudo_id')
        if (s.indexOf(prefixo) === 0) {
          const n = parseInt(s.slice(prefixo.length), 10)
          if (!isNaN(n) && n > maxSeq) maxSeq = n
        }
      }
    } catch (err) {
      console.error('conteudos: falha ao calcular sequência', err)
    }
    cid = prefixo + String(maxSeq + 1).padStart(4, '0')
    r.set('conteudo_id', cid)
  }

  // pendências nomeadas (RN-3.001/3.002) — INLINE
  const pend = []
  if (!r.getString('titulo')) pend.push('campo_minimo_ausente:titulo')
  if (!r.getString('corpo')) pend.push('campo_minimo_ausente:corpo')
  if (!r.getString('fonte')) pend.push('fonte_nao_declarada')
  const vig = r.getString('vigencia_fim')
  if (vig) {
    const vigDate = new Date(vig)
    if (!isNaN(vigDate.getTime()) && vigDate.getTime() < Date.now()) pend.push('vigencia_vencida')
  }
  r.set('pendencias', JSON.stringify(pend))

  // versionamento / duplicidade (RN-3.003) — INLINE
  const blocoNovo = r.getString('bloco') || ''
  const tipoBloco = r.getString('tipo') || ''
  const anteriorId = r.getString('versao_anterior')
  const blocoSeguro = blocoNovo.replace(/'/g, '')
  const tipoSeguro = tipoBloco.replace(/'/g, '')
  if (anteriorId) {
    let anterior = null
    try {
      anterior = $app.findFirstRecordByData('conteudos', 'conteudo_id', anteriorId)
    } catch (err) {
      anterior = null
    }
    if (!anterior) {
      throw new BadRequestError(
        'Bloco anterior "' +
          anteriorId +
          '" não encontrado — informe o conteudo_id da versão que está sendo substituída (RN-3.003).',
      )
    }
    if (anterior.getString('substituido_por')) {
      throw new BadRequestError(
        'O bloco ' +
          anteriorId +
          ' já foi substituído por ' +
          anterior.getString('substituido_por') +
          ' — parta sempre da versão vigente (RN-3.003).',
      )
    }
    if (anterior.getString('tipo') !== tipoBloco || anterior.getString('bloco') !== blocoNovo) {
      throw new BadRequestError(
        'A versão anterior precisa ser do mesmo tipo e bloco (' +
          anterior.getString('tipo') +
          ' / ' +
          anterior.getString('bloco') +
          ') — RN-3.003.',
      )
    }
    r.set('versao', anterior.getInt('versao') + 1)
  } else {
    r.set('versao', 1)
    try {
      const vigentes = $app.findRecordsByFilter(
        'conteudos',
        "tipo = '" + tipoSeguro + "' && bloco = '" + blocoSeguro + "' && status != 'substituido'",
        '',
        1,
        0,
      )
      if (vigentes.length > 0) {
        let evDup = null
        try {
          const colD = $app.findCollectionByNameOrId('auditoria')
          evDup = new Record(colD)
          evDup.set(
            'event_id',
            'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
          )
          evDup.set('ator_id', auth ? auth.id : '')
          evDup.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
          evDup.set('ator_papel', auth ? auth.get('role') || '' : '')
          evDup.set('acao', 'criar_conteudo')
          evDup.set('pedido_id_ref', cid)
          evDup.set('campo', 'bloco')
          evDup.set('antes', tipoBloco + '/' + blocoNovo)
          evDup.set('depois', '')
          evDup.set(
            'motivo',
            'Duplicidade bloqueada: já existe versão vigente deste bloco (RN-3.003).',
          )
          evDup.set('versao', 1)
          evDup.set('resultado', 'negado')
          $app.save(evDup)
        } catch (err2) {
          console.error('conteudos: falha ao registrar duplicidade', err2)
        }
        throw new BadRequestError(
          'Já existe uma versão vigente do bloco "' +
            blocoNovo +
            '" em ' +
            tipoBloco +
            ' (' +
            vigentes[0].getString('conteudo_id') +
            ') — crie a nova versão a partir dela para preservar a trilha (RN-3.003).',
        )
      }
    } catch (err) {
      if (err instanceof BadRequestError) throw err
      console.error('conteudos: falha ao checar duplicidade', err)
    }
  }

  // status decidido pelas pendências — nunca aprovado incompleto
  if (pend.length > 0) {
    r.set('status', 'pendente_aprovacao')
  } else if (r.getString('status') === 'aprovado') {
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Aprovação de bloco exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    r.set('status', 'aprovado')
  } else if (!r.getString('status')) {
    r.set('status', 'rascunho')
  }

  // RN-3.003: só existe UMA versão vigente por tipo+bloco. Quando a nova versão já nasce
  // aprovada ("Salvar e aprovar"), a anterior é marcada como substituída AQUI — sem isso
  // duas versões ficariam vigentes (falha real achada no 1º run do TDD CP-F3-003).
  const nasceuAprovada = r.getString('status') === 'aprovado'

  // LIÇÃO T-F1-009: primeiro e.next() cria o registro; auditoria DEPOIS (sem evento órfão)
  const res = e.next()
  if (nasceuAprovada && anteriorId) {
    try {
      const anterior = $app.findFirstRecordByData('conteudos', 'conteudo_id', anteriorId)
      anterior.set('status', 'substituido')
      anterior.set('substituido_por', cid)
      $app.save(anterior)
    } catch (err) {
      console.error('conteudos: falha ao marcar versão anterior como substituída', err)
    }
  }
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
    ev.set('acao', anteriorId ? 'substituir_conteudo' : 'criar_conteudo')
    ev.set('pedido_id_ref', cid)
    ev.set('campo', 'status')
    ev.set('antes', anteriorId || '')
    ev.set('depois', r.getString('status'))
    ev.set('motivo', motivo)
    ev.set('versao', r.getInt('versao') || 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('conteudos: falha ao registrar criação', err)
  }
  return res
}, 'conteudos')

// ---------- UPDATE: aprovação com motivo; bloco aprovado não é editado no lugar ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'conteudos') return e.next()
  const auth = e.auth
  const r = e.record
  const original = e.record.original()
  const motivo = e.requestInfo().body?.motivo || ''

  // pendências recalculadas — INLINE
  const pend = []
  if (!r.getString('titulo')) pend.push('campo_minimo_ausente:titulo')
  if (!r.getString('corpo')) pend.push('campo_minimo_ausente:corpo')
  if (!r.getString('fonte')) pend.push('fonte_nao_declarada')
  const vig = r.getString('vigencia_fim')
  if (vig) {
    const vigDate = new Date(vig)
    if (!isNaN(vigDate.getTime()) && vigDate.getTime() < Date.now()) pend.push('vigencia_vencida')
  }
  r.set('pendencias', JSON.stringify(pend))

  const statusNovo = r.getString('status')
  const statusAntes = original.getString('status')

  const mudouConteudo =
    r.getString('titulo') !== original.getString('titulo') ||
    r.getString('corpo') !== original.getString('corpo') ||
    r.getString('fonte') !== original.getString('fonte') ||
    r.getString('vigencia_fim') !== original.getString('vigencia_fim')

  // RN-3.003: bloco aprovado NÃO é editado no lugar — a alteração é uma nova versão
  if (statusAntes === 'aprovado' && mudouConteudo) {
    let evNeg = null
    try {
      const colN = $app.findCollectionByNameOrId('auditoria')
      evNeg = new Record(colN)
      evNeg.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      evNeg.set('ator_id', auth ? auth.id : '')
      evNeg.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      evNeg.set('ator_papel', auth ? auth.get('role') || '' : '')
      evNeg.set('acao', 'editar_conteudo')
      evNeg.set('pedido_id_ref', r.getString('conteudo_id'))
      evNeg.set('campo', 'conteudo')
      evNeg.set('antes', 'aprovado')
      evNeg.set('depois', 'aprovado')
      evNeg.set('motivo', motivo || 'Tentativa de editar bloco aprovado no lugar (RN-3.003).')
      evNeg.set('versao', original.getInt('versao') || 1)
      evNeg.set('resultado', 'negado')
      $app.save(evNeg)
    } catch (err2) {
      console.error('conteudos: falha ao registrar negativa de edição', err2)
    }
    throw new BadRequestError(
      'Bloco aprovado não é editado no lugar — crie a nova versão informando a versão anterior, para preservar a trilha (RN-3.003).',
    )
  }

  // aprovação: exige zero pendências e motivo
  if (statusNovo === 'aprovado' && statusAntes !== 'aprovado') {
    if (pend.length > 0) {
      throw new BadRequestError(
        'Bloco com pendências não pode ser aprovado: ' + pend.join(', ') + ' (RN-3.001/3.002).',
      )
    }
    // T-F3-002 (CA-3-004/CA-3-006): aprovar exige CONFERÊNCIA contra a fonte declarada.
    // Divergência registrada ou bloco nunca conferido não vira aprovado — o caminho é
    // registrar a conferência e resolver a divergência, nunca escolher em silêncio.
    const conf = r.getString('conferencia')
    if (conf !== 'conferido') {
      throw new BadRequestError(
        'Bloco precisa ser CONFERIDO contra a fonte declarada antes de ser aprovado ' +
          '(estado atual: ' +
          (conf || 'nao_conferido') +
          ') — CA-3-004/CA-3-006.',
      )
    }
    if (!r.getString('fonte_ref')) {
      throw new BadRequestError(
        'Informe onde o texto está na fonte (fonte_ref — ex.: "Proposta 2026-0212, seção PAGAMENTO") para a conferência ser auditável (CA-3-006).',
      )
    }
    // ATENÇÃO JSVM (achado real na v0.0.172–173): o JSONField chega como []byte do Go.
    // Array.isArray() não reconhece slice, e JSON.stringify([]byte("[]")) devolve "[91,93]"
    // — números dos bytes, NÃO "[]". Era isso que fazia a lista VAZIA ser lida como
    // "tem divergência" e travava toda aprovação. Aqui o texto é normalizado: se vier
    // como array de bytes, é decodificado de volta para a string JSON.
    let divergTxt = ''
    try {
      const dv = r.get('divergencias')
      if (dv !== null && dv !== undefined) {
        divergTxt = String(JSON.stringify(dv) || '')
        const semEspaco = divergTxt.replace(/\s/g, '')
        // detecta array de bytes: [91,93] / [93] / [] etc.
        if (/^\[\d+(,\d+)*\]$/.test(semEspaco) && semEspaco !== '[]') {
          try {
            const bytes = JSON.parse(semEspaco)
            let decodificado = ''
            for (let i = 0; i < bytes.length; i++) decodificado += String.fromCharCode(bytes[i])
            divergTxt = decodificado
          } catch (errDec) {
            // mantém o texto original
          }
        }
      }
    } catch (errD) {
      divergTxt = ''
    }
    const limpo = divergTxt.replace(/\s/g, '')
    const temDivergencia =
      limpo !== '' && limpo !== '[]' && limpo !== 'null' && limpo !== '{}' && limpo !== '"[]"'
    if (temDivergencia || conf === 'divergente') {
      throw new BadRequestError(
        'Há divergência registrada entre fontes neste bloco — resolva a reconciliação antes de aprovar; nenhuma versão é escolhida em silêncio (CA-3-004).',
      )
    }
    if (!motivo || motivo.length < 10) {
      throw new BadRequestError(
        'Aprovação de bloco exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
  }

  const aprovandoAgora = statusNovo === 'aprovado' && statusAntes !== 'aprovado'
  const mudouStatus = statusNovo !== statusAntes

  // T-F3-002 (CA-3-006): quem conferiu e quando — preenchido pelo servidor, nunca pelo
  // cliente, para o relatório de reconciliação ter ator e data confiáveis.
  const confAntes = original.getString('conferencia')
  const confNovo = r.getString('conferencia')
  const conferenciaMudou = confNovo !== '' && confNovo !== confAntes
  if (conferenciaMudou) {
    r.set('conferido_por', auth ? auth.get('name') || auth.get('email') || auth.id : 'sistema')
    r.set('conferido_em', new Date().toISOString())
  }

  if (mudouStatus || motivo || aprovandoAgora || conferenciaMudou) {
    const res = e.next()
    // ao aprovar a nova versão, a anterior passa a "substituido" com trilha (RN-3.003)
    if (aprovandoAgora) {
      const anteriorId = r.getString('versao_anterior')
      if (anteriorId) {
        try {
          const anterior = $app.findFirstRecordByData('conteudos', 'conteudo_id', anteriorId)
          anterior.set('status', 'substituido')
          anterior.set('substituido_por', r.getString('conteudo_id'))
          $app.save(anterior)
        } catch (err) {
          console.error('conteudos: falha ao marcar versão anterior como substituída', err)
        }
      }
    }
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
      ev.set(
        'acao',
        aprovandoAgora
          ? 'aprovar_conteudo'
          : conferenciaMudou
            ? 'conferir_conteudo'
            : 'editar_conteudo',
      )
      ev.set('pedido_id_ref', r.getString('conteudo_id'))
      ev.set('campo', conferenciaMudou && !aprovandoAgora ? 'conferencia' : 'status')
      ev.set('antes', conferenciaMudou && !aprovandoAgora ? confAntes : statusAntes)
      ev.set('depois', conferenciaMudou && !aprovandoAgora ? confNovo : statusNovo)
      ev.set('motivo', motivo)
      ev.set('versao', r.getInt('versao') || original.getInt('versao') || 1)
      ev.set('resultado', 'permitido')
      $app.save(ev)
    } catch (err) {
      console.error('conteudos: falha ao registrar edição/aprovação', err)
    }
    return res
  }

  return e.next()
}, 'conteudos')

// ---------- DELETE: bloqueado (retenção) + auditado ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'conteudos') return e.next()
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
    ev.set('pedido_id_ref', e.record.getString('conteudo_id'))
    ev.set('campo', '')
    ev.set('antes', e.record.getString('status'))
    ev.set('depois', '')
    ev.set('motivo', 'Tentativa de exclusão de bloco de conteúdo (retenção).')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('conteudos: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError(
    'Blocos de conteúdo não podem ser excluídos (retenção) — use substituição com trilha (RN-3.004).',
  )
}, 'conteudos')
