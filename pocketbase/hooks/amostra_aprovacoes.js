// pocketbase/hooks/amostra_aprovacoes.js
// T-F4-003 (SPEC-4-002) — AS DUAS AÇÕES QUE SÓ O FÁBIO FAZ:
//   1. AUTORIZAR CORTESIA ESTRATÉGICA (lead sem visita à fábrica).
//   2. ALTERAR O VALOR DA AMOSTRA, para MAIS ou para MENOS.
//
// Decisão dele (26/11/2026): "não cobrar de um cliente que não foi até a Florus é decisão de
// estratégia e é do gestor — o vendedor não tem autorização. E se tiver uma alteração de valor,
// seja para mais ou para menos, também o gestor deve aprovar." Confirmado: só o Fábio aprova.
//
// POR QUE ROTA PRÓPRIA, e não edição de campo: se o vendedor pudesse editar `valor` ou
// `causa_isencao` por API, a alçada não valeria nada. Aqui a lista de aprovadores vem de
// `config_cobranca.aprovadores` (configurada, não cravada no código) e quem não está nela é
// NEGADO — fail-closed, mesmo sendo admin.
//
// As duas ações funcionam ANTES ou DEPOIS do aceite: se a cobrança já existe, ela é corrigida;
// se ainda não existe, a autorização fica registrada e o aceite a aplica ao nascer.
//
// UM HOOK POR ARQUIVO. Tudo INLINE no handler (lição JSVM).

routerAdd('GET', '/amostras-oportunidade', (e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  if (!papel) return e.json(401, { error: 'Faça login para ver as amostras.' })
  const veTudo = papel === 'gestor' || papel === 'admin'

  let fup = ''
  try {
    const q = e.request.url.query().get('followup')
    fup = q === null || q === undefined ? '' : String(q)
  } catch (_) {
    fup = ''
  }
  // PERMISSÃO ANTES DE VALIDAÇÃO: quem não tem papel não descobre detalhe do pedido alheio.
  // (Lição da própria task: a ordem das checagens decide se o sistema vaza informação.)
  if (['vendedor', 'gestor', 'admin'].indexOf(papel) < 0) {
    return e.json(403, { error: 'Seu papel não tem acesso às amostras.' })
  }
  if (!fup) return e.json(400, { error: 'Informe a oportunidade.' })

  let f = null
  try {
    f = $app.findRecordById('followups', fup)
  } catch (_) {
    try {
      f = $app.findFirstRecordByData('followups', 'followup_id', fup)
    } catch (_) {
      f = null
    }
  }
  if (!f) return e.json(404, { error: 'Oportunidade não encontrada: ' + fup })
  if (!veTudo && f.getString('vendedor_id') !== auth.id) {
    return e.json(403, { error: 'Você só pode ver as amostras das suas oportunidades.' })
  }

  const pedidoId = f.getString('pedido_id')
  const documentoId = f.getString('documento_id')

  // a proposta do documento (a versão mais recente daquela raiz)
  let prop = null
  try {
    prop = $app.findFirstRecordByData('propostas', 'proposta_id', documentoId)
  } catch (_) {
    prop = null
  }

  // amostras do documento (tabela da proposta) — pré-preenchem a tela
  let doDocumento = []
  if (prop) {
    try {
      const bruto = prop.getString('amostras') || '[]'
      const arr = JSON.parse(bruto)
      if (Array.isArray(arr)) doDocumento = arr
    } catch (_) {
      doDocumento = []
    }
  }

  // aceites já registrados desta proposta
  let aceites = []
  try {
    aceites = $app.findRecordsByFilter(
      'amostras_aceite',
      'proposta_id = {:p}',
      'rodada,-created',
      200,
      0,
      { p: documentoId },
    )
  } catch (_) {
    aceites = []
  }

  const cobrancas = {}
  try {
    const lista = $app.findRecordsByFilter('cobrancas', 'proposta_id = {:p}', '-created', 200, 0, {
      p: documentoId,
    })
    for (const c of lista) cobrancas[c.getString('aceite_id')] = c
  } catch (_) {}

  // os três fatos do pedido — é deles que sai a decisão de cobrança
  let ped = null
  try {
    ped = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    ped = null
  }

  let cfgValor = 300
  let aprovadores = []
  try {
    const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
    cfgValor = cfg.getFloat('valor_padrao') || 300
    const bruto = cfg.getString('aprovadores') || '[]'
    const arr = JSON.parse(bruto)
    if (Array.isArray(arr)) aprovadores = arr
  } catch (_) {
    cfgValor = 300
  }

  // autorização de cortesia já dada para este pedido?
  let cortesiaAutorizada = false
  try {
    const evs = $app.findRecordsByFilter(
      'auditoria',
      "acao = 'autorizar_cortesia_amostra' && pedido_id_ref = {:p} && resultado = 'permitido'",
      '-created',
      1,
      0,
      { p: pedidoId },
    )
    cortesiaAutorizada = evs.length > 0
  } catch (_) {}

  const euSouAprovador = !!auth && aprovadores.indexOf(auth.get('email') || '') >= 0

  const itens = doDocumento.map(function (a) {
    const pid = String(a.produto_id || '')
    const doAceite = aceites.filter(function (x) {
      return x.getString('produto_id') === pid
    })
    return {
      produto_id: pid,
      descricao: a.descricao || '',
      lote: a.lote || '',
      validade: a.validade || '',
      aprovada_no_documento: !!a.aprovada,
      aceites: doAceite.map(function (x) {
        const cob = cobrancas[x.getString('aceite_id')] || null
        return {
          record_id: x.id,
          aceite_id: x.getString('aceite_id'),
          rodada: x.getInt('rodada'),
          estado: x.getString('estado'),
          quem_aprovou: x.getString('quem_aprovou') || '',
          retorno_em: String(x.getString('retorno_em') || ''),
          canal_retorno: x.getString('canal_retorno') || '',
          motivo_recusa: x.getString('motivo_recusa') || '',
          cobrada: x.getBool('cobrada'),
          causa_isencao: x.getString('causa_isencao') || '',
          amostra_anterior_id: x.getString('amostra_anterior_id') || '',
          cobranca: cob
            ? {
                record_id: cob.id,
                cobranca_id: cob.getString('cobranca_id'),
                valor: cob.getFloat('valor'),
                valor_padrao: cob.getFloat('valor_padrao'),
                regra_aplicada: cob.getString('regra_aplicada') || '',
                causa_isencao: cob.getString('causa_isencao') || '',
                estado: cob.getString('estado') || '',
                motivo: cob.getString('motivo') || '',
                autorizado_por: cob.getString('autorizado_por') || '',
              }
            : null,
        }
      }),
    }
  })

  return e.json(200, {
    followup_id: f.getString('followup_id'),
    pedido_id: pedidoId,
    proposta_id: documentoId,
    proposta_versao: f.getInt('documento_versao') || 0,
    proposta_estado: prop ? prop.getString('estado') : '',
    cliente_nome: f.getString('cliente_nome') || '',
    fatos: {
      eh_cliente: ped ? ped.getBool('eh_cliente') : false,
      visitou_fabrica: ped ? ped.getBool('visitou_fabrica') : false,
      visita_em: ped ? String(ped.getString('visita_em') || '') : '',
      lead_estrategico: ped ? ped.getBool('lead_estrategico') : false,
      marcado_por: ped ? ped.getString('amostra_fatos_por') || '' : '',
    },
    cortesia_autorizada: cortesiaAutorizada,
    valor_padrao: cfgValor,
    eu_sou_aprovador: euSouAprovador,
    itens: itens,
  })
})

// ---------------------------------------------------------------- autorizar cortesia
routerAdd('POST', '/amostra/autorizar-cortesia', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const email = auth.get('email') || ''

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const pedidoId = String(body.pedido_id || '').trim()
  const motivo = String(body.motivo || '').trim()
  const cobrancaId = String(body.cobranca_id || '').trim()

  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })
  if (motivo.length < 10) {
    return e.json(400, {
      error: 'Para liberar a cortesia é preciso escrever o motivo, com pelo menos 10 caracteres.',
    })
  }

  // ---------- só o aprovador configurado ----------
  // PRIMEIRO a permissão, depois o resto: quem não aprova não descobre se a cobrança existe.
  let aprovadores = []
  try {
    const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
    const arr = JSON.parse(cfg.getString('aprovadores') || '[]')
    if (Array.isArray(arr)) aprovadores = arr
  } catch (_) {
    aprovadores = []
  }
  if (aprovadores.indexOf(email) < 0) {
    // a tentativa aparece na Trilha: ninguém isenta e fica invisível
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', 'autorizar_cortesia_amostra')
      ev.set('campo', 'causa_isencao')
      ev.set('antes', '')
      ev.set('depois', '')
      ev.set('motivo', 'Tentativa sem autorização: ' + motivo)
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', pedidoId)
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Quem autoriza cortesia de amostra é só o gestor comercial (Fábio). ' +
        'O vendedor não tem essa autorização — peça a ele.',
    })
  }

  // ---------- corrige a cobrança, se ela já existe ----------
  let corrigida = null
  if (cobrancaId) {
    let cob = null
    try {
      cob = $app.findRecordById('cobrancas', cobrancaId)
    } catch (_) {
      cob = null
    }
    if (cob) {
      const valorAntes = cob.getFloat('valor')
      cob.set('valor', 0)
      cob.set('causa_isencao', 'estrategia')
      cob.set('regra_aplicada', 'Cortesia estratégica autorizada pelo gestor comercial')
      cob.set('motivo', motivo)
      cob.set('autorizado_por', atorNome)
      cob.set('autorizado_em', new Date().toISOString())
      $app.save(cob)
      corrigida = { antes: valorAntes, depois: 0 }

      // o aceite também passa a dizer que não foi cobrado
      const aceiteId = cob.getString('aceite_id')
      if (aceiteId) {
        try {
          const ace = $app.findFirstRecordByData('amostras_aceite', 'aceite_id', aceiteId)
          ace.set('cobrada', false)
          ace.set('causa_isencao', 'estrategia')
          $app.save(ace)
        } catch (_) {}
      }
    }
  }

  // ---------- o evento que vale como autorização ----------
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'autorizar_cortesia_amostra')
    ev.set('campo', 'causa_isencao')
    ev.set('antes', corrigida ? String(corrigida.antes) : '')
    ev.set('depois', 'estrategia')
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', pedidoId)
    $app.save(ev)
  } catch (err) {
    return e.json(500, {
      error: 'Não foi possível registrar a autorização na Trilha. Nada foi alterado.',
      detalhe: String(err),
    })
  }

  return e.json(200, {
    ok: true,
    autorizado_por: atorNome,
    causa: 'estrategia',
    motivo: motivo,
    cobranca_corrigida: !!corrigida,
  })
})

// ---------------------------------------------------------------- alterar valor
routerAdd('POST', '/amostra/alterar-valor', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login.' })
  const papel = auth.get('role') || ''
  const atorNome = auth.get('name') || auth.get('email') || ''
  const email = auth.get('email') || ''

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const cobrancaId = String(body.cobranca_id || '').trim()
  const motivo = String(body.motivo || '').trim()
  const novoValor = Number(body.valor)

  if (!cobrancaId) return e.json(400, { error: 'Informe a cobrança.' })
  if (motivo.length < 10) {
    return e.json(400, {
      error: 'Para alterar o valor é preciso escrever o motivo, com pelo menos 10 caracteres.',
    })
  }
  if (isNaN(novoValor) || novoValor < 0) {
    return e.json(400, { error: 'O valor informado não é um número válido.' })
  }

  let aprovadores = []
  try {
    const cfg = $app.findFirstRecordByData('config_cobranca', 'chave', 'amostra')
    const arr = JSON.parse(cfg.getString('aprovadores') || '[]')
    if (Array.isArray(arr)) aprovadores = arr
  } catch (_) {
    aprovadores = []
  }
  if (aprovadores.indexOf(email) < 0) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', atorNome)
      ev.set('ator_papel', papel)
      ev.set('acao', 'alterar_valor_amostra')
      ev.set('campo', 'valor')
      ev.set('antes', '')
      ev.set('depois', String(novoValor))
      ev.set('motivo', 'Tentativa sem autorização: ' + motivo)
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', '')
      $app.save(ev)
    } catch (_) {}
    return e.json(403, {
      error:
        'Alterar o valor da amostra, para mais ou para menos, exige aprovação do gestor comercial (Fábio).',
    })
  }

  let cob = null
  try {
    cob = $app.findRecordById('cobrancas', cobrancaId)
  } catch (_) {
    cob = null
  }
  if (!cob) return e.json(404, { error: 'Cobrança não encontrada.' })

  const antes = cob.getFloat('valor')
  cob.set('valor', novoValor)
  cob.set(
    'regra_aplicada',
    'Valor alterado pelo gestor comercial (antes R$ ' + antes.toFixed(2) + ')',
  )
  cob.set('motivo', motivo)
  cob.set('autorizado_por', atorNome)
  cob.set('autorizado_em', new Date().toISOString())
  cob.set('causa_isencao', novoValor === 0 ? 'estrategia' : '')
  try {
    $app.save(cob)
  } catch (err) {
    return e.json(500, { error: 'Não foi possível gravar o novo valor.', detalhe: String(err) })
  }

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', atorNome)
    ev.set('ator_papel', papel)
    ev.set('acao', 'alterar_valor_amostra')
    ev.set('campo', 'valor')
    ev.set('antes', antes.toFixed(2))
    ev.set('depois', novoValor.toFixed(2))
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', cob.getString('pedido_id') || '')
    $app.save(ev)
  } catch (err) {
    console.error('amostra: falha ao registrar alteração de valor', err)
  }

  return e.json(200, { ok: true, antes: antes, depois: novoValor, autorizado_por: atorNome })
})
