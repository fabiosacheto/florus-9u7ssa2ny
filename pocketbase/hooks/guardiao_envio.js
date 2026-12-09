// pocketbase/hooks/guardiao_envio.js
// T-F5-06 — A TRAVA CRÍTICA NO MOMENTO DO ENVIO (SPEC-5-002).
//
// DECISÃO DO CHAMPION (09/12/2026): **"pendência crítica bloqueia o envio."** A trava mora no
// SERVIDOR, não na tela: esconder botão não impede ninguém de chamar a API.
//
// POR QUE ESTE ARQUIVO EXISTE, se `montagem_proposta.js` já nega a REVISÃO com pendência
// bloqueante: aquela negação comparava o carimbo `pendencias_envio`, gravado quando a proposta
// foi montada. Entre montar e enviar, um bloco pode ter VENCIDO ou sido substituído. Aqui o
// conteúdo é REAVALIADO no instante do envio — é o único momento em que isso importa.
//
// ESTE ARQUIVO NÃO DUPLICA O `registro_envios.js`: lá é o ato (canal, destinatário, chave,
// idempotência, próxima ação). Aqui é só a pergunta "este documento pode ir ao cliente hoje?".
// Um hook por arquivo, como manda esta instância.
//
// ATENÇÃO JSVM: lógica INLINE; nada de função declarada fora do callback.

onRecordCreateRequest((e) => {
  if (e.collection.name !== 'envios') return e.next()
  const r = e.record
  const tipo = r.getString('tipo_documento')
  const docId = r.getString('documento_id')
  // Sem tipo/documento não é assunto deste arquivo — o registro_envios nega com motivo próprio.
  if (!docId || (tipo !== 'proposta' && tipo !== 'folder')) return e.next()

  const auth = e.auth

  // ---- 1. lê o documento enviado ----
  let doc = null
  try {
    doc = $app.findFirstRecordByData(
      tipo === 'proposta' ? 'propostas' : 'folders',
      tipo === 'proposta' ? 'proposta_id' : 'folder_id',
      docId,
    )
  } catch (err) {
    // documento inexistente não é assunto daqui: o registro_envios recusa com a mensagem certa
    return e.next()
  }

  // ---- 2. lê a base de conteúdo (falha de leitura NÃO pode virar "tudo certo") ----
  const mapa = {}
  try {
    const aprovados = $app.findRecordsByFilter('conteudos', "status = 'aprovado'", '', 2000, 0)
    for (const c of aprovados) mapa[c.getString('conteudo_id')] = c
    const outros = $app.findRecordsByFilter(
      'conteudos',
      "status != 'aprovado' && substituido_por = ''",
      '',
      2000,
      0,
    )
    for (const c of outros) {
      if (!mapa[c.getString('conteudo_id')]) mapa[c.getString('conteudo_id')] = c
    }
  } catch (err) {
    // Sem fonte, o emissor escolhe entre bloquear sem motivo provado ou liberar sem verificação.
    // A regra do champion é clara: pendência crítica bloqueia. Falha de leitura é pendência.
    throw new BadRequestError(
      'Não foi possível verificar o conteúdo do documento agora (a base de conteúdo não respondeu). ' +
        'O envio fica preservado e pode ser tentado de novo: ' +
        String(err).slice(0, 120),
    )
  }

  // ---- 3. reavalia o conteúdo NO DIA DO ENVIO ----
  let blocos = []
  try {
    blocos = JSON.parse(doc.getString('blocos') || '[]')
  } catch (err) {
    blocos = []
  }
  const criticos = []
  if (!Array.isArray(blocos) || blocos.length === 0) {
    criticos.push('sem bloco de conteúdo')
  } else {
    for (const b of blocos) {
      const cid = String(b.conteudo_id || '')
      if (!cid) {
        criticos.push('bloco sem conteúdo')
        continue
      }
      const c = mapa[cid]
      if (!c) {
        criticos.push(cid + ' (sem registro de conteúdo)')
        continue
      }
      // registro do PocketBase: só getString — propriedade direta devolve undefined
      if (String(c.getString('status') || '') !== 'aprovado') {
        criticos.push(cid + ' (' + (c.getString('status') || 'sem estado') + ')')
        continue
      }
      if (!String(c.getString('fonte_ref') || '').trim()) {
        criticos.push(cid + ' (sem fonte declarada)')
        continue
      }
      const vig = String(c.getString('vigencia_fim') || '')
      if (vig && vig.slice(0, 10) < new Date().toISOString().slice(0, 10)) {
        criticos.push(cid + ' (venceu em ' + vig.slice(0, 10) + ')')
      }
    }
  }

  if (criticos.length === 0) return e.next()

  // ---- 4. registra a negativa na Trilha, com o que trava e o dono ----
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth ? auth.id : '')
    ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
    ev.set('ator_papel', auth ? auth.get('role') || '' : '')
    ev.set('acao', 'bloquear_envio_conteudo')
    ev.set('campo', 'documento_id')
    ev.set('antes', '')
    ev.set('depois', String(docId))
    ev.set(
      'motivo',
      'Pendência crítica de conteúdo: ' + criticos.slice(0, 8).join('; ') + ' · dono: Marketing',
    )
    ev.set('versao', doc.getInt('versao') || 0)
    ev.set('resultado', 'negado')
    ev.set('pedido_id_ref', doc.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('guardiao_envio: falha ao registrar a negativa', err)
  }

  throw new BadRequestError(
    'Envio bloqueado: o documento tem pendência crítica de conteúdo — ' +
      criticos.slice(0, 6).join('; ') +
      (criticos.length > 6 ? ' e mais ' + (criticos.length - 6) : '') +
      '. Dono da correção: Marketing. A lista completa fica no menu "Qualidade" (gestor e Regulatório).',
  )
})
