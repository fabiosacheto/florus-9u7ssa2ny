// pocketbase/hooks/registro_envios.js
// T-F3-006 — Envio e confirmação de recebimento (SPEC-3-004, CA-3-017…022).
//
// PROCESSO DO CHAMPION (23/11/2026) — este arquivo implementa o processo dele, não um
// desenho meu. Leia antes de mudar:
//   • O vendedor gera o PDF pelo sistema e envia pelo WhatsApp (entrega MANUAL). O sistema
//     NÃO envia nada: registra o ato.
//   • DOIS atos: ENVIO (data/hora + canal) e CONFIRMAÇÃO DE RECEBIMENTO (um ato só, que
//     significa "o cliente recebeu E as dúvidas foram esclarecidas"). O champion recusou
//     separar recebimento de entendimento: acontecem na mesma ligação.
//   • O objetivo é o vendedor FALAR com o cliente. Ele não recebe processo extra para
//     preencher; ele recebe um campo por ato real.
//
// REGRAS (servidor decide, a tela não):
//   RN-3.013 / CA-3-018 — só proposta/folder em `revisada` (ou já `enviada`) pode ser
//     enviada; rascunho é NEGADO com motivo e auditado.
//   RN-3.014 / CA-3-019 — ação sem alçada cadastrada é NEGADA (fail-closed).
//   RN-3.015 / CA-3-020 — reenvio do mesmo documento+versão+destinatário não duplica.
//   RN-3.016 / CA-3-021 — falha preserva a tentativa com pendência de reconciliação.
//   ORDEM — não se confirma antes de enviar.
//
// ATENÇÃO JSVM: lógica inline nos callbacks; campos da auditoria conferidos no schema
// (`event_id`, `antes`, `depois`, `ator_papel`) — nome inventado derruba com 500.

// =============================== utilidades (repetidas por callback: top-level não vale) ===============================

// =============================== CREATE ===============================
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'envios') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const agora = new Date()

  function registrar(acao, campo, antes, depois, resultado, motivoEv) {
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
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('documento_versao') || 0)
      ev.set('resultado', resultado || 'sucesso')
      // ACHADO DO ENSAIO T-F3-008 (25/11/2026): sem esta referência o evento de envio não
      // aparecia na Trilha filtrada por pedido — o envio da proposta existia e ficava
      // invisível para quem consulta a história do pedido.
      ev.set('pedido_id_ref', r.getString('pedido_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('envios: falha ao registrar auditoria', acao, err)
    }
  }

  // ---- RN-3.014 / CA-3-019: alçada, fail-closed ----
  // A ação é derivada do que o registro traz: confirmação só entra pelo UPDATE.
  const ACAO = 'registrar_envio'
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', ACAO)
  } catch (err) {
    alcada = null
  }
  if (!alcada) {
    registrar(
      'registrar_envio',
      'alcada',
      '',
      '',
      'negado',
      'Ação sem alçada cadastrada (fail-closed)',
    )
    throw new ForbiddenError(
      'Envio não permitido: a ação "registrar_envio" não tem alçada cadastrada (fail-closed).',
    )
  }
  const minimo = alcada.getString('papel_minimo')
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    registrar('registrar_envio', 'papel', papel, minimo, 'negado', 'Papel abaixo da alçada mínima')
    throw new ForbiddenError(
      'Seu papel (' +
        (papel || 'sem papel') +
        ') não permite registrar envio. Mínimo: ' +
        minimo +
        '.',
    )
  }

  // ---- validação do ato de envio ----
  const tipo = r.getString('tipo_documento')
  const docId = r.getString('documento_id')
  if (tipo !== 'proposta' && tipo !== 'folder') {
    throw new BadRequestError('Informe o tipo do documento: proposta ou folder.')
  }
  if (!docId) throw new BadRequestError('Informe o documento enviado.')

  const canal = r.getString('canal')
  if (canal !== 'whatsapp' && canal !== 'email') {
    throw new BadRequestError('Informe o canal do envio: WhatsApp ou e-mail.')
  }
  const destinatario = (r.getString('destinatario') || '').trim()
  if (destinatario.length < 3) {
    throw new BadRequestError('Informe para quem a proposta foi enviada.')
  }

  // ---- RN-3.013 / CA-3-018: só documento revisado (ou já enviado) pode ser enviado ----
  let doc = null
  try {
    if (tipo === 'proposta') {
      doc = $app.findFirstRecordByData('propostas', 'proposta_id', docId)
    } else {
      doc = $app.findFirstRecordByData('folders', 'folder_id', docId)
    }
  } catch (err) {
    doc = null
  }
  if (!doc) {
    throw new BadRequestError('Documento não encontrado: ' + docId + '.')
  }
  if (doc.getString('substituido_por')) {
    throw new BadRequestError(
      'O documento ' +
        docId +
        ' foi substituído por ' +
        doc.getString('substituido_por') +
        '. Envie a versão vigente.',
    )
  }
  const estadoDoc = doc.getString('estado')
  if (estadoDoc !== 'revisada' && estadoDoc !== 'enviada') {
    registrar(
      'registrar_envio',
      'estado',
      estadoDoc,
      'negado',
      'negado',
      'Tentativa de enviar documento em ' + estadoDoc,
    )
    throw new BadRequestError(
      'Não é possível enviar: o documento está em "' +
        estadoDoc +
        '". Só proposta ou folder revisado pode ser enviado.',
    )
  }

  // =====================================================================================
  // T-F4-007 — CHAVE ESTÁVEL DE DESTINATÁRIO (pendência P3 da Fase 3)
  // DECISÃO DO CHAMPION (05/12/2026): **A — vincular ao contato do pedido, com telefone/e-mail
  // como rede.**
  //
  // O DEFEITO: a comparação era pelo TEXTO DIGITADO. "Maria Erotides" e
  // "Maria — Gerente de Compras (+55 11 99311-7171)" são a mesma pessoa e viraram dois envios
  // (ENV-2026-0011 e ENV-2026-0012). Texto à mão não é identidade.
  //
  // A chave é montada AQUI, no servidor, e NUNCA vem do cliente:
  //   1. contato do pedido  → pedido_id|nome-do-contato        (o caminho normal)
  //   2. sem nome           → pedido_id|tel:só-digitos  /  pedido_id|mail:e-mail
  //   3. sem pedido/contato → txt:texto-normalizado            (último recurso, declarado)
  // O que o vendedor digitou continua gravado em `destinatario`: o fato do envio não é reescrito.  //
  // SEGUNDO DEFEITO, achado quando o TDD foi preparado: a checagem comparava a versão que vinha
  // NO PEDIDO DO NAVEGADOR (`r.getInt('documento_versao')`, sempre 0 no create) com a versão do
  // registro existente — ou seja, não negava NADA e quem barrava era o índice único do banco, com
  // "Failed to create record". Agora compara com a versão do DOCUMENTO, e a negativa tem motivo.
  // =====================================================================================
  function semAcento(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[àáâãä]/g, 'a')
      .replace(/[èéêë]/g, 'e')
      .replace(/[ìíîï]/g, 'i')
      .replace(/[òóôõö]/g, 'o')
      .replace(/[ùúûü]/g, 'u')
      .replace(/ç/g, 'c')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  }
  function soDigitos(s) {
    return String(s || '').replace(/[^0-9]/g, '')
  }
  function esc(s) {
    return String(s || '').replace(/'/g, "\\'")
  }

  const versaoDoc = doc.getInt('versao') || 0
  let destinatarioChave = ''
  let destinatarioOrigem = 'texto'
  const digitado = semAcento(destinatario)
  const digitadoDigitos = soDigitos(destinatario)
  const digitadoEmail = String(destinatario || '')
    .toLowerCase()
    .trim()
  const pedidoDoDoc = doc.getString('pedido_id')
  if (pedidoDoDoc) {
    let pedido = null
    try {
      pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoDoDoc)
    } catch (err) {
      pedido = null
    }
    if (pedido) {
      const nomeContato = semAcento(pedido.getString('contato_nome') || pedido.getString('contato'))
      const celular = soDigitos(pedido.getString('contato_celular'))
      const email = String(pedido.getString('contato_email') || '')
        .toLowerCase()
        .trim()
      // O texto digitado é reconhecido como o contato do pedido por NOME, TELEFONE ou E-MAIL —
      // é a rede B fazendo o seu trabalho. Quem casou, entra na chave do contato.
      const casouNome =
        nomeContato &&
        (digitado === nomeContato ||
          digitado.indexOf(nomeContato + ' ') === 0 ||
          digitado.indexOf(' ' + nomeContato) > 0)
      const casouTelefone =
        celular && digitadoDigitos && celular.slice(-9) === digitadoDigitos.slice(-9)
      const casouEmail = email && digitadoEmail === email
      if (nomeContato && (casouNome || casouTelefone || casouEmail)) {
        destinatarioChave = pedidoDoDoc + '|' + nomeContato
        destinatarioOrigem = 'contato_pedido'
      } else if (casouTelefone) {
        destinatarioChave = pedidoDoDoc + '|tel:' + celular
        destinatarioOrigem = 'telefone'
      } else if (casouEmail) {
        destinatarioChave = pedidoDoDoc + '|mail:' + email
        destinatarioOrigem = 'email'
      } else if (digitado) {
        // OUTRO DESTINATÁRIO: quem recebeu não é o contato do pedido (um diretor, um sócio).
        // Isso é EXCEÇÃO DECLARADA e tem chave própria — bloqueá-la seria inventar uma regra
        // que o processo não tem: é legítimo mandar a proposta para outra pessoa do cliente.
        destinatarioChave = pedidoDoDoc + '|outro:' + digitado
        destinatarioOrigem = 'texto'
      }
    }
  }
  if (!destinatarioChave) {
    // Rede final: pedido sem contato nenhum. A chave é o texto normalizado do destinatário —
    // evita bloquear um envio legítimo quando não há contato para vincular.
    destinatarioChave = 'txt:' + digitado
    destinatarioOrigem = 'texto'
  }

  r.set('destinatario_chave', destinatarioChave)
  r.set('destinatario_origem', destinatarioOrigem)

  // ---- CA-3-020 / RN-4.016: idempotência pela CHAVE, não pelo texto ----
  let duplicado = null
  try {
    const existentes = $app.findRecordsByFilter(
      'envios',
      "documento_id = '" +
        esc(docId) +
        "' && destinatario_chave = '" +
        esc(destinatarioChave) +
        "'",
      '-created',
      50,
      0,
    )
    for (const ex of existentes) {
      if ((ex.getInt('documento_versao') || 0) === versaoDoc) {
        duplicado = ex
        break
      }
    }
  } catch (err) {
    // Falha de leitura aqui não pode virar "não existe": o índice único do banco continua sendo
    // a barreira final, e essa checagem melhora a MENSAGEM, não a proteção.
    console.error('envios: falha ao checar idempotência', err)
  }
  if (duplicado) {
    registrar(
      'registrar_envio',
      'envio_id',
      duplicado.getString('envio_id'),
      destinatarioChave,
      'negado',
      'Reenvio idempotente: mesmo contato, documento e versão (chave ' + destinatarioOrigem + ')',
    )
    throw new BadRequestError(
      'Este envio já foi registrado (' +
        duplicado.getString('envio_id') +
        ') para o mesmo contato e a mesma versão do documento. ' +
        'O registro é do CONTATO do pedido (' +
        (doc.getString('cliente_nome') || pedidoDoDoc || docId) +
        '), então escrever o nome de outro jeito não cria um envio novo. ' +
        'Nenhum registro duplicado foi criado.',
    )
  }

  // ---- número do envio, gerado no servidor ----
  const ano = agora.getFullYear()
  const prefixo = 'ENV-' + ano + '-'
  let seq = 0
  try {
    const anteriores = $app.findRecordsByFilter(
      'envios',
      "envio_id ~ '" + prefixo + "'",
      '-envio_id',
      50,
      0,
    )
    for (const x of anteriores) {
      const partes = String(x.getString('envio_id') || '').split('-')
      const n = parseInt(partes[2], 10)
      if (!isNaN(n) && n > seq) seq = n
    }
  } catch (err) {
    console.error('envios: falha ao ler sequência', err)
  }

  // ---- posse: vendedor dono (ou gestor/admin em nome dele) ----
  if (!r.getString('vendedor_id') && auth) r.set('vendedor_id', auth.id)
  if (!r.getString('vendedor_nome') && auth) {
    r.set('vendedor_nome', auth.get('name') || auth.get('email') || '')
  }
  // Vendedor só registra envio do próprio documento.
  if (papel === 'vendedor') {
    const dono = doc.getString('vendedor_id')
    if (dono && dono !== auth.id) {
      registrar(
        'registrar_envio',
        'vendedor_id',
        dono,
        auth.id,
        'negado',
        'Vendedor não é dono do documento',
      )
      throw new ForbiddenError('Você só pode registrar envio dos seus próprios documentos.')
    }
  }

  // A versão vem SEMPRE do documento, nunca do cliente: `getString` num campo number
  // devolve vazio, e foi assim que a versão gravou 0 no primeiro TDD.
  r.set('documento_versao', versaoDoc)
  if (!r.getString('cliente_nome')) {
    r.set('cliente_nome', doc.getString('cliente_nome') || doc.getString('titulo') || '')
  }
  if (!r.getString('pedido_id') && doc.getString('pedido_id'))
    r.set('pedido_id', doc.getString('pedido_id'))
  if (!r.getString('enviado_em')) r.set('enviado_em', agora.toISOString())

  r.set('envio_id', prefixo + String(seq + 1).padStart(4, '0'))
  r.set('estado', 'enviado') // confirmação só vem depois, pelo UPDATE
  r.set('confirmado_em', '')
  r.set('confirmado_por', '')

  // =====================================================================================
  // T-F5-08 (09/12/2026) — A TRILHA SÓ REGISTRA O QUE ACONTECEU.
  //
  // O DEFEITO, medido no banco: este evento de SUCESSO era gravado ANTES do `e.next()`.
  // Se a trava do guardião (`guardiao_envio.js`), o índice de idempotência ou qualquer
  // validação barrasse o create depois, o registro em `envios` NÃO existia e o evento de
  // sucesso FICAVA. Resultado: 53 eventos de sucesso contra 41 envios gravados, e o
  // documento 2026-0094 com 2 eventos e 1 envio. Era exatamente o que o consultor mandou
  // não somar sem comprovar.
  //
  // POR QUE AQUI E NÃO LÁ ATRÁS: `e.next()` é o que grava. Só depois dele se sabe que o
  // envio existe. Os dados do evento são lidos do REGISTRO (`r`), não das variáveis da
  // requisição, porque o registro é o que ficou gravado — inclusive quando o hook preenche
  // `cliente_nome` ou `pedido_id` a partir do documento.
  const res = e.next()

  registrar(
    'registrar_envio',
    'estado',
    '',
    'enviado',
    'sucesso',
    'Envio registrado por ' +
      (r.getString('canal') || canal) +
      ' para ' +
      (r.getString('destinatario') || destinatario) +
      ' · ' +
      (r.getString('documento_id') || docId),
  )

  // ---------------- T-F4-001: a PRÓXIMA AÇÃO nasce do envio (SPEC-4-001) ----------------
  // Criada aqui, depois do envio gravado, porque é o único ponto comprovado de execução deste
  // runtime para o ato (o hook after-success não dispara nesta instância). Se falhar, o envio
  // permanece e a fila mostra "envio sem próxima ação" — o caminho de recuperação da SPEC.
  // O follow-up NÃO envia mensagem, não negocia e não fecha: só organiza (regra da fase).
  try {
    const envioId = r.getString('envio_id')
    let jaExiste = null
    try {
      jaExiste = $app.findFirstRecordByData('followups', 'envio_id', envioId)
    } catch (_) {
      jaExiste = null
    }
    if (!jaExiste) {
      let slaDias = 3
      try {
        const cfg = $app.findFirstRecordByData('config_followup', 'chave', 'followup')
        slaDias = cfg.getInt('sla_dias') || 3
      } catch (_) {
        slaDias = 3
      }
      const enviadoEm = new Date(String(r.getString('enviado_em') || '').replace(' ', 'T'))
      const base = isNaN(enviadoEm.getTime()) ? agora : enviadoEm
      const prazo = new Date(base.getTime() + slaDias * 24 * 60 * 60 * 1000)
      let seq = 0
      try {
        const anteriores = $app.findRecordsByFilter('followups', '', '-followup_id', 500, 0)
        for (const x of anteriores) {
          const n = parseInt(String(x.getString('followup_id') || '').split('-')[2], 10)
          if (!isNaN(n) && n > seq) seq = n
        }
      } catch (_) {
        seq = 0
      }
      const f = new Record($app.findCollectionByNameOrId('followups'))
      f.set('followup_id', 'FU-' + agora.getFullYear() + '-' + String(seq + 1).padStart(4, '0'))
      f.set('envio_id', envioId)
      f.set('pedido_id', r.getString('pedido_id') || '')
      f.set('cliente_nome', r.getString('cliente_nome') || '')
      f.set('documento_id', docId)
      f.set('documento_versao', r.getInt('documento_versao') || 0)
      f.set('canal', canal)
      f.set('destinatario', destinatario)
      f.set(
        'proxima_acao',
        'Confirmar com o cliente o recebimento da proposta e esclarecer as dúvidas',
      )
      f.set('vendedor_id', r.getString('vendedor_id') || '')
      f.set('vendedor_nome', r.getString('vendedor_nome') || '')
      f.set('sla_dias', slaDias)
      f.set('enviado_em', base.toISOString())
      f.set('prazo_em', prazo.toISOString())
      f.set('estado', 'aberta')
      f.set('origem', 'envio')
      f.set('motivo', '')
      $app.save(f)

      try {
        const colA = $app.findCollectionByNameOrId('auditoria')
        const evF = new Record(colA)
        evF.set(
          'event_id',
          'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        )
        evF.set('ator_id', r.getString('vendedor_id') || '')
        evF.set('ator_nome', r.getString('vendedor_nome') || '')
        evF.set('ator_papel', 'sistema')
        evF.set('acao', 'criar_followup')
        evF.set('campo', 'prazo_em')
        evF.set('antes', '')
        evF.set('depois', prazo.toISOString().slice(0, 10))
        evF.set(
          'motivo',
          'Próxima ação criada pelo envio ' + envioId + ' (prazo de ' + slaDias + ' dias)',
        )
        evF.set('versao', r.getInt('documento_versao') || 0)
        evF.set('resultado', 'permitido')
        evF.set('pedido_id_ref', r.getString('pedido_id') || '')
        $app.save(evF)
      } catch (errA) {
        console.error('followup: falha ao registrar auditoria da criação', errA)
      }
    }
  } catch (errF) {
    console.error('followup: falha ao criar a próxima ação do envio', errF)
  }

  return res
})

// =============================== UPDATE ===============================
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'envios') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const acao = String(body.acao || '')
  const agora = new Date()

  function registrar(acaoEv, campo, antes, depois, resultado, motivoEv) {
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
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('documento_versao') || 0)
      ev.set('resultado', resultado || 'sucesso')
      // Mesma correção do CREATE: o evento do envio precisa carregar o pedido.
      ev.set('pedido_id_ref', r.getString('pedido_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('envios: falha ao registrar auditoria (update)', acaoEv, err)
    }
  }

  // ============ FAIL-CLOSED DE AÇÃO (defeito real encontrado 24/11/2026) ============
  // Mesmo defeito dos hooks de proposta e folder: ação não reconhecida atravessava o arquivo
  // e saía pelo `return e.next()` do fim, respondendo 200 sem fazer nada. Aqui a lista é a das
  // ações que a tela de Envios realmente envia. Qualquer outra é NEGADA com motivo e trilha.
  const ACOES_DESTA_COLECAO = ['confirmar_recebimento', 'registrar_falha', 'marcar_duplicado']
  if (acao && ACOES_DESTA_COLECAO.indexOf(acao) < 0) {
    registrar(
      'acao_desconhecida',
      'acao',
      acao,
      '',
      'negado',
      'Ação desconhecida negada por padrão (fail-closed). Nenhuma alteração foi gravada.',
    )
    throw new BadRequestError(
      'A ação "' +
        acao +
        '" não existe nesta etapa do sistema — nada foi alterado. As ações válidas para o ' +
        'envio são: ' +
        ACOES_DESTA_COLECAO.join(', ') +
        '. Se você chegou aqui por um botão da tela, ele está desatualizado: recarregue a página.',
    )
  }

  // O fato do envio é imutável: nem vendedor nem gestor reescrevem a história.
  const CONGELADOS = [
    'envio_id',
    'documento_id',
    'tipo_documento',
    'documento_versao',
    'enviado_em',
    'canal',
    'destinatario',
    // T-F4-007: a chave é do servidor. Nem vendedor nem gestor a reescrevem.
    'destinatario_chave',
    'destinatario_origem',
  ]
  for (const campo of CONGELADOS) {
    if (body[campo] !== undefined) {
      throw new BadRequestError(
        'O campo "' + campo + '" registra o que aconteceu no envio e não pode ser alterado.',
      )
    }
  }

  // ---- AÇÃO: confirmar recebimento (o ato único do champion) ----
  if (acao === 'confirmar_recebimento') {
    // RN-3.014 / fail-closed também aqui.
    let alcada = null
    try {
      alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'confirmar_recebimento')
    } catch (err) {
      alcada = null
    }
    if (!alcada) {
      registrar(
        'confirmar_recebimento',
        'alcada',
        '',
        '',
        'negado',
        'Ação sem alçada (fail-closed)',
      )
      throw new ForbiddenError(
        'Confirmação não permitida: a ação "confirmar_recebimento" não tem alçada cadastrada.',
      )
    }
    const minimo = alcada.getString('papel_minimo')
    const ordem = { vendedor: 1, gestor: 2, admin: 3 }
    if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
      registrar('confirmar_recebimento', 'papel', papel, minimo, 'negado', 'Papel abaixo da alçada')
      throw new ForbiddenError('Seu papel não permite confirmar recebimento.')
    }

    // ORDEM DO PROCESSO: não existe confirmação sem envio.
    if (r.getString('estado') === 'confirmado') {
      throw new BadRequestError(
        'Este envio já está confirmado (' +
          (r.getString('confirmado_em') || '') +
          '). ' +
          'A confirmação não se repete — para um novo contato, registre um novo envio.',
      )
    }
    if (r.getString('estado') !== 'enviado') {
      throw new BadRequestError('Só é possível confirmar recebimento de um envio já registrado.')
    }

    // Vendedor confirma só o próprio envio.
    if (papel === 'vendedor' && r.getString('vendedor_id') !== auth.id) {
      throw new ForbiddenError('Você só pode confirmar recebimento dos seus próprios envios.')
    }

    const contato = String(body.contato_confirmacao || '').trim()
    if (contato.length < 2) {
      throw new BadRequestError(
        'Informe com quem do lado do cliente você falou. A confirmação é o registro de uma conversa.',
      )
    }

    const antes = r.getString('estado')
    r.set('confirmado_em', body.confirmado_em || agora.toISOString())
    r.set('confirmado_por', auth ? auth.get('name') || auth.get('email') || '' : '')
    r.set('contato_confirmacao', contato)
    r.set('meio_confirmacao', String(body.meio_confirmacao || '').slice(0, 60))
    r.set('observacoes', String(body.observacoes || '').slice(0, 2000))
    r.set('estado', 'confirmado')
    r.set('pendencia_reconciliacao', '')

    registrar(
      'confirmar_recebimento',
      'estado',
      antes,
      'confirmado',
      'sucesso',
      'Cliente recebeu e dúvidas esclarecidas · contato: ' + contato,
    )
    return e.next()
  }

  // ---- AÇÃO: marcar como duplicado (25/11/2026) ----
  // ACHADO DO TESTE DO CHAMPION: a idempotência é por documento+versão+destinatário, e o
  // destinatário é TEXTO LIVRE — "Maria Erotides" e "Maria — Gerente de Compras (+55 11 …)"
  // são a mesma pessoa e passaram como dois envios distintos. O sistema precisa poder
  // reconhecer isso SEM apagar (retenção) e SEM mentir que falhou: "falhou" é sobre o ato
  // não ter concluído, e aqui o ato concluiu — o registro é que foi feito em duplicidade.
  // A marca fica visível em `observacoes` (que a tela sempre mostra) e na trilha.
  if (acao === 'marcar_duplicado') {
    let alcada = null
    try {
      alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'registrar_envio')
    } catch (err) {
      alcada = null
    }
    const minimoDup = alcada ? alcada.getString('papel_minimo') : ''
    const ordemDup = { vendedor: 1, gestor: 2, admin: 3 }
    if (!minimoDup || !ordemDup[papel] || ordemDup[papel] < (ordemDup[minimoDup] || 99)) {
      registrar(
        'marcar_duplicado',
        'papel',
        papel,
        minimoDup,
        'negado',
        'Papel abaixo da alçada para marcar duplicado',
      )
      throw new ForbiddenError('Seu papel não permite marcar envio como duplicado.')
    }
    const motivo = String(body.motivo || '').trim()
    if (motivo.length < 10) {
      throw new BadRequestError(
        'Diga por que este registro é duplicado (mínimo 10 caracteres) — é o que fica na trilha.',
      )
    }
    const notaDup =
      '[DUPLICADO — registrado por engano] ' +
      motivo +
      ' · marcado por ' +
      (auth ? auth.get('name') || auth.get('email') || '' : '') +
      ' em ' +
      new Date().toISOString().slice(0, 16).replace('T', ' ')
    const obsAntes = String(r.getString('observacoes') || '')
    if (obsAntes.indexOf('[DUPLICADO') === 0) {
      throw new BadRequestError('Este envio já está marcado como duplicado.')
    }
    r.set('observacoes', notaDup + (obsAntes ? ' — antes: ' + obsAntes : ''))
    registrar(
      'marcar_duplicado',
      'observacoes',
      obsAntes.slice(0, 120),
      'marcado como duplicado',
      'sucesso',
      motivo,
    )
    return e.next()
  }

  // ---- AÇÃO: registrar falha (CA-3-021: tentativa preservada) ----
  if (acao === 'registrar_falha') {
    const motivo = String(body.motivo || '').trim()
    if (motivo.length < 10) {
      throw new BadRequestError(
        'Descreva o que falhou (mínimo 10 caracteres) para a reconciliação.',
      )
    }
    const antes = r.getString('estado')
    r.set('estado', 'falhou')
    r.set('pendencia_reconciliacao', motivo.slice(0, 500))
    registrar('registrar_falha', 'estado', antes, 'falhou', 'sucesso', motivo)
    return e.next()
  }

  return e.next()
})

// =============================== DELETE (retenção) ===============================
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'envios') return e.next()
  throw new BadRequestError(
    'Envio não é apagado (retenção): é registro de um ato que aconteceu. ' +
      'Para corrigir, registre um novo envio.',
  )
})
