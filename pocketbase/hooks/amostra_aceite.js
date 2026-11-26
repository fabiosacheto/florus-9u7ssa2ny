// pocketbase/hooks/amostra_aceite.js
// T-F4-003 (SPEC-4-002) — ACEITE DA AMOSTRA E COBRANÇA OBSERVADA.
//
// A REGRA DE DINHEIRO, dita pelo champion em 26/11/2026 (não se reinterpreta):
//   1. Já é CLIENTE da Florus?                          → NÃO cobra (causa: cliente)
//   2. Não é cliente e VISITOU a fábrica?               → NÃO cobra (causa: visita_fabrica)
//   3. Não é cliente, não visitou, é LEAD ESTRATÉGICO?  → NÃO cobra (causa: estrategia)
//                                                          — e SÓ O FÁBIO autoriza
//   4. Nenhum dos acima                                 → COBRA o valor padrão (hoje R$ 300)
//   + SEGUNDA AMOSTRA NUNCA É COBRADA: se a amostra anterior da mesma proposta foi RECUSADA
//     (cheiro, textura, desempenho), a nova não é cobrada MESMO DE OUTRA LINHA.
//     (causa: reposicao_por_recusa) — aplicado pelo SISTEMA, não decidido pelo vendedor.
//
// QUEM PODE O QUÊ: vendedor dono registra aceite e vê a cobrança nascer; NÃO altera valor e
// NÃO isenta. Só o Fábio (lista em `config_cobranca.aprovadores`) autoriza cortesia estratégica
// e mudança de valor — confirmado por ele nesta mesma decisão.
//
// O QUE ESTE HOOK NÃO FAZ: não envia nada ao cliente, não altera a tabela de amostras da
// proposta (documento congelado), não mexe em pagamento (T-F4-004).
//
// DOIS ACHADOS REAIS DESTA TASK (26/11), que valem para toda task futura:
//   1. `findRecordsByFilter` com `~` NÃO funcionou no runtime do hook (voltou vazio) — o
//      contador do número ficava em 1 e o segundo aceite batia no índice único. Em vez de
//      confiar no filtro, conto registros e confiro a existência do candidato antes de usar.
//   2. A resposta de `e.next()` NÃO traz os campos gravados (`getString` volta vazio), então a
//      cobrança era gravada sem o vínculo com o aceite. O número é guardado em variável ANTES
//      do `next()` e usado depois — nunca lido de volta do retorno.
//
// UM HOOK POR ARQUIVO (lição da T-F4-001).

onRecordCreateRequest((e) => {
  if (e.collection.name !== 'amostras_aceite') return e.next()

  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const r = e.record
  const atorNome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const atorId = auth ? auth.id : ''

  function txt(nome) {
    return String(r.getString(nome) || '').trim()
  }

  const propostaId = txt('proposta_id')
  const pedidoId = txt('pedido_id')
  const produtoId = txt('produto_id')

  // ---------- número do aceite: gerado no SERVIDOR ----------
  // Gerar no navegador foi o buraco que a Fase 3 achou no número do pedido (duas abas gravando
  // o mesmo número). Aqui é no servidor, e o candidato é conferido um a um.
  let aceiteNumero = ''
  try {
    const total = $app.countRecords('amostras_aceite')
    for (let i = 1; i <= 200 && !aceiteNumero; i++) {
      const candidato = 'ACE-2026-' + String(total + i).padStart(4, '0')
      let jaExiste = false
      try {
        $app.findFirstRecordByData('amostras_aceite', 'aceite_id', candidato)
        jaExiste = true
      } catch (_) {
        jaExiste = false
      }
      if (!jaExiste) aceiteNumero = candidato
    }
  } catch (_) {
    aceiteNumero = ''
  }
  if (!aceiteNumero) {
    aceiteNumero = 'ACE-2026-' + String(Date.now()).slice(-6)
  }
  r.set('aceite_id', aceiteNumero)

  function registrar(campo, antes, depois, motivo, resultado) {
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
      ev.set('acao', 'registrar_aceite_amostra')
      ev.set('campo', campo)
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivo || '')
      ev.set('versao', 0)
      ev.set('resultado', resultado || 'permitido')
      ev.set('pedido_id_ref', pedidoId || '')
      ev.set('followup_id_ref', txt('followup_id') || '')
      $app.save(ev)
    } catch (err) {
      console.error('amostra_aceite: falha ao registrar auditoria', err)
      throw new BadRequestError(
        'Não foi possível registrar o evento na Trilha, então o aceite não foi gravado. Tente de novo.',
      )
    }
  }

  // ---------- 1. alçada (fail-closed) ----------
  let alcada = null
  try {
    alcada = $app.findFirstRecordByData('matriz_alcadas', 'acao', 'registrar_aceite_amostra')
  } catch (_) {
    alcada = null
  }
  if (!alcada) {
    throw new ForbiddenError(
      'A ação "registrar_aceite_amostra" não tem alçada cadastrada (fail-closed).',
    )
  }
  const ordem = { vendedor: 1, gestor: 2, admin: 3 }
  const minimo = alcada.getString('papel_minimo')
  if (!ordem[papel] || ordem[papel] < (ordem[minimo] || 99)) {
    throw new ForbiddenError(
      'Seu papel (' + (papel || 'sem papel') + ') não permite registrar aceite de amostra.',
    )
  }

  // ---------- 2. a proposta existe e já foi enviada ----------
  // Amostra nasce DEPOIS de o cliente aprovar os valores (ordem do processo, T-F3-008).
  let prop = null
  try {
    prop = $app.findFirstRecordByData('propostas', 'proposta_id', propostaId)
  } catch (_) {
    prop = null
  }
  if (!prop) {
    throw new BadRequestError('Proposta não encontrada: ' + (propostaId || 'sem número') + '.')
  }
  const estadoProp = prop.getString('estado')
  if (estadoProp !== 'enviada' && estadoProp !== 'revisada') {
    throw new BadRequestError(
      'A amostra só é registrada depois de a proposta ser enviada ao cliente (esta está "' +
        estadoProp +
        '"). A ordem é: proposta → cliente aprova os valores → amostra → teste → aceite.',
    )
  }

  // ---------- 3. posse ----------
  const dono = prop.getString('vendedor_id')
  if (papel === 'vendedor' && dono && dono !== atorId) {
    throw new ForbiddenError(
      'Você só pode registrar amostras das suas próprias propostas. Esta é de outro vendedor.',
    )
  }

  // ---------- 4. o ciclo: rodada e reposição ----------
  // ACHADO REAL (27/11): `findRecordsByFilter` com bind de parâmetro (`{:p}`) NÃO funciona no
  // runtime do hook — voltava vazio, a rodada ficava sempre em 1 e a reposição batia no índice
  // único. Passa a montar o filtro com o valor já embutido, escapando a aspa simples.
  const propostaSegura = String(propostaId).replace(/'/g, "\\'")
  let anteriores = []
  try {
    anteriores = $app.findRecordsByFilter(
      'amostras_aceite',
      "proposta_id = '" + propostaSegura + "'",
      '-created',
      200,
      0,
    )
  } catch (err) {
    // LIÇÃO (26/11): catch vazio esconde erro de leitura e ele parece ausência de dado. Aqui a
    // falha é DITA, não engolida — foi um `invalid sort field` que custou três ciclos de correção.
    console.error('amostra_aceite: falha ao ler os aceites anteriores: ' + String(err))
    throw new BadRequestError(
      'Não consegui conferir as amostras anteriores desta proposta, então o aceite não foi ' +
        'gravado (para não cobrar errado). Detalhe: ' +
        String(err),
    )
  }

  // ---------- 4a. o cliente RECUSOU e pediu outra: é o ciclo normal, não erro ----------
  // ACHADO REAL (26/11): eu barrava qualquer segunda entrada da mesma linha, e com isso o
  // vendedor não conseguia registrar a reposição quando o cliente recusava por cheiro/textura
  // — justamente o caso que o champion descreveu. Só bloqueia quando a ÚLTIMA entrada daquela
  // amostra ainda vale (enviada/aprovada); recusada libera a rodada seguinte.
  const mesmaAmostra = anteriores.filter(function (a) {
    return a.getString('produto_id') === produtoId
  })
  if (mesmaAmostra.length > 0) {
    const ultima = mesmaAmostra[0]
    if (ultima.getString('estado') !== 'recusada') {
      throw new BadRequestError(
        'Esta amostra já tem aceite registrado na rodada ' +
          ultima.getInt('rodada') +
          ' (estado: ' +
          ultima.getString('estado') +
          '). Se o cliente recusou, registre a recusa primeiro — é ela que libera a nova amostra ' +
          'sem cobrança.',
      )
    }
  }

  // ---------- 4b. a recusa que abre a reposição vale para a PROPOSTA, não para a linha ----------
  // CORREÇÃO DE DEFEITO (27/11, o TDD pegou): eu olhava só a recusa da MESMA linha e cobrava a
  // reposição de outra linha. A regra do champion é explícita: "essa nova amostra não é cobrada,
  // mesmo que seja de uma linha diferente". Então a referência é a ÚLTIMA amostra registrada na
  // proposta inteira — se ela foi recusada, o que vem agora é reposição e não se cobra.
  let recusada = null
  if (anteriores.length > 0 && anteriores[0].getString('estado') === 'recusada') {
    recusada = anteriores[0]
  }
  // ---------- RODADA = A AMOSTRA (o kit), NÃO O PRODUTO (champion 27/11) ----------
  // "Quando o cliente solicita Amostra o valor inclui vários produtos." Então os produtos
  // aprovados de um mesmo envio pertencem à MESMA rodada: a rodada só avança quando a anterior
  // foi RECUSADA (o cliente pediu outra amostra). Antes eu incrementava por produto e isso
  // multiplicava a cobrança — era o erro que ele apontou (3 produtos viravam R$ 900).
  let rodada = 1
  if (anteriores.length > 0) {
    const ultimaDaProposta = anteriores[0]
    rodada = ultimaDaProposta.getInt('rodada') || 1
    if (ultimaDaProposta.getString('estado') === 'recusada') rodada = rodada + 1
  }

  const estado = txt('estado') || 'enviada'
  if (['enviada', 'aprovada', 'recusada'].indexOf(estado) < 0) {
    throw new BadRequestError('Estado inválido para a amostra: ' + estado + '.')
  }
  if (estado === 'recusada' && txt('motivo_recusa').length < 10) {
    throw new BadRequestError(
      'Para registrar a recusa é preciso escrever o motivo, com pelo menos 10 caracteres — ' +
        'é o que explica por que a próxima amostra não é cobrada (cheiro, textura, desempenho…).',
    )
  }

  r.set('rodada', rodada)
  if (recusada) {
    r.set('amostra_anterior_id', recusada.getString('aceite_id'))
  }

  // ---------- 5. DECISÃO DA COBRANÇA — a regra do champion, aplicada aqui ----------
  let ped = null
  try {
    ped = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    ped = null
  }
  const ehCliente = ped ? ped.getBool('eh_cliente') : false
  const visitou = ped ? ped.getBool('visitou_fabrica') : false
  const estrategico = ped ? ped.getBool('lead_estrategico') : false

  let cobrada = true
  let causa = ''
  if (recusada) {
    cobrada = false
    causa = 'reposicao_por_recusa'
  } else if (ehCliente) {
    cobrada = false
    causa = 'cliente'
  } else if (visitou) {
    cobrada = false
    causa = 'visita_fabrica'
  } else if (estrategico) {
    let autorizado = false
    try {
      const pedidoSeguro = String(pedidoId).replace(/'/g, "\\'")
      const evs = $app.findRecordsByFilter(
        'auditoria',
        "acao = 'autorizar_cortesia_amostra' && pedido_id_ref = '" +
          pedidoSeguro +
          "' && resultado = 'permitido'",
        '-created',
        1,
        0,
      )
      autorizado = evs.length > 0
    } catch (_) {
      autorizado = false
    }
    cobrada = !autorizado
    causa = autorizado ? 'estrategia' : ''
  }

  r.set('cobrada', cobrada)
  r.set('causa_isencao', causa)
  r.set('registrado_por', atorNome)
  if (!r.getString('vendedor_id')) r.set('vendedor_id', dono || atorId)

  // guarda o número ANTES do next(): depois dele o retorno não traz os campos (achado 2)
  const numeroGravado = aceiteNumero
  const resultado = e.next()

  // ---------- 5b. REEMBOLSO PREVISTO (regra do champion, 27/11) ----------
  // "o valor de R$ 300,00 cobrados pela 'Amostra' é reembolsado no momento da produção e em
  // formato de desconto no valor total do projeto."
  //
  // A RECUSA NÃO PERDE O REEMBOLSO (decisão dele na mesma conversa): se o cliente recusou a 1ª
  // amostra (cobrada), pediu outra (não cobrada) e APROVOU na 2ª rodada, os R$ 300 da primeira
  // TAMBÉM voltam como desconto. Ou seja: a aprovação em qualquer rodada resgata o reembolso de
  // TODAS as amostras efetivamente cobradas daquela proposta — no fim o cliente paga uma amostra
  // só, e ela volta como abatimento.
  //
  // A EFETIVAÇÃO do abatimento no valor do projeto é a T-F4-004; aqui só se marca que é devido.
  if (estado === 'aprovada') {
    try {
      const propSegRee = String(propostaId).replace(/'/g, "\\'")
      const cobrancasDaProposta = $app.findRecordsByFilter(
        'cobrancas',
        "proposta_id = '" + propSegRee + "' && valor > 0",
        '-created',
        200,
        0,
      )
      for (const cb of cobrancasDaProposta) {
        if (cb.getBool('reembolso_previsto')) continue
        cb.set('reembolso_previsto', true)
        cb.set('reembolso_forma', 'desconto_no_projeto')
        $app.save(cb)
      }
    } catch (err) {
      // não derruba o aceite por causa disso, mas DIZ que falhou (lição do catch vazio)
      console.error('amostra_aceite: falha ao marcar o reembolso previsto: ' + String(err))
    }
  }

  // ---------- 6. a COBRANÇA nasce do aceite aprovado ----------
  // Uma cobrança por amostra (índice único em `aceite_id`). Sem cobrança, a linha é gravada com
  // valor 0 e a CAUSA — o relatório mostra quanto a Florus deixou de faturar e por quê, em vez
  // de a cortesia desaparecer como se nunca tivesse existido.
  if (estado === 'aprovada') {
    try {
      // ---------- UMA COBRANÇA POR AMOSTRA (proposta + rodada) ----------
      // Sem isso, aprovar 3 produtos geraria 3 cobranças de R$ 300. A amostra é uma só, com os
      // produtos que tiver (champion 27/11/2026).
      let jaCobrada = null
      try {
        const propSeg = String(propostaId).replace(/'/g, "\\'")
        const lista = $app.findRecordsByFilter(
          'cobrancas',
          "proposta_id = '" + propSeg + "' && rodada = " + rodada,
          '-created',
          1,
          0,
        )
        jaCobrada = lista.length > 0 ? lista[0] : null
      } catch (_) {
        jaCobrada = null
      }
      if (jaCobrada) {
        registrar(
          'amostra',
          '',
          (produtoId || 'amostra') + ' r' + rodada + ' ' + estado + ' (amostra já cobrada)',
          'Amostra desta rodada já tem cobrança — não se cobra duas vezes pela mesma amostra',
          'permitido',
        )
        return resultado
      }

      let valorPadrao = 300
      try {
        const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
        valorPadrao = cfg.getFloat('valor_padrao') || 300
      } catch (_) {
        valorPadrao = 300
      }
      // número da cobrança conferido do mesmo jeito (o filtro não é confiável aqui)
      let cobNumero = ''
      const totalCob = $app.countRecords('cobrancas')
      for (let i = 1; i <= 200 && !cobNumero; i++) {
        const candidato = 'COB-2026-' + String(totalCob + i).padStart(4, '0')
        let existe = false
        try {
          $app.findFirstRecordByData('cobrancas', 'cobranca_id', candidato)
          existe = true
        } catch (_) {
          existe = false
        }
        if (!existe) cobNumero = candidato
      }
      if (!cobNumero) cobNumero = 'COB-2026-' + String(Date.now()).slice(-6)

      const colCob = $app.findCollectionByNameOrId('cobrancas')
      const c = new Record(colCob)
      c.set('cobranca_id', cobNumero)
      c.set('pedido_id', pedidoId)
      c.set('proposta_id', propostaId)
      c.set('aceite_id', numeroGravado)
      c.set('cliente_nome', txt('cliente_nome'))
      c.set('vendedor_id', dono || atorId)
      c.set('rodada', rodada)
      c.set('valor', cobrada ? valorPadrao : 0)
      c.set('valor_padrao', valorPadrao)
      c.set(
        'regra_aplicada',
        cobrada
          ? 'Valor padrão da AMOSTRA (kit), uma vez por amostra — config_cobranca'
          : 'Sem cobrança — ' + causa,
      )
      c.set('causa_isencao', causa)
      c.set('estado', 'observada')
      // reembolso: o valor da amostra volta como desconto no projeto quando o cliente aprova
      // os produtos e a produção começa (champion 27/11). A efetivação é a T-F4-004.
      c.set('reembolso_previsto', cobrada)
      c.set('reembolso_forma', cobrada ? 'desconto_no_projeto' : 'nao_se_aplica')
      // frete: R$ 300 vale para destinatário no Brasil; fora do Brasil é à parte, calculado
      // pelo endereço e pela empresa de remessa — o sistema registra, não calcula.
      // o país vem do aceite; se o campo não vier preenchido, tenta o endereço do pedido
      let pais = txt('destino_pais')
      if (!pais && ped) {
        const uf = String(ped.getString('endereco_estado') || '').toUpperCase()
        const cidade = String(ped.getString('endereco_cidade') || '')
        if (uf)
          pais = 'Brasil' // pedido com UF é brasileiro
        else if (cidade) pais = cidade
      }
      const paisUp = String(pais || '').toUpperCase()
      const internacional =
        !!paisUp && paisUp.indexOf('BRASIL') < 0 && paisUp !== 'BR' && paisUp.indexOf('BRAZIL') < 0
      c.set('internacional', internacional)
      c.set('destino_pais', pais)
      r.set('destino_pais', pais)
      r.set('internacional', internacional)
      c.set('frete_valor', 0)
      c.set('motivo', 'Cobrança da amostra (kit) gerada pelo aceite — rodada ' + rodada)
      $app.save(c)
    } catch (err) {
      console.error('amostra_aceite: falha ao gerar a cobrança', err)
      throw new BadRequestError(
        'O aceite foi gravado (' +
          numeroGravado +
          '), mas a cobrança não pôde ser gerada: ' +
          String(err) +
          '. Avise o gestor antes de seguir.',
      )
    }
  }

  registrar(
    'amostra',
    '',
    (produtoId || 'amostra') +
      ' r' +
      rodada +
      ' ' +
      estado +
      (cobrada ? ' (cobrada)' : ' (sem cobrança: ' + causa + ')'),
    txt('motivo_recusa') ||
      'Aceite da amostra ' +
        numeroGravado +
        ' registrado (' +
        (txt('quem_aprovou') ? 'por ' + txt('quem_aprovou') : 'sem nome do aprovador') +
        ')',
    'permitido',
  )
  return resultado
}, 'amostras_aceite')
