// pocketbase/hooks/fechamento.js
// T-F5-04 (SPEC-5-001) — ACEITE FINAL E FECHAMENTO HUMANO (escrita).
//
// Decisões do champion (08/12/2026):
//   1. O cliente confirma o aceite POR E-MAIL. O sistema NÃO lê caixa de e-mail: o aceite é
//      REGISTRADO por quem recebeu a mensagem (de quem veio, quando, o trecho, e quem digitou).
//   2. Registram o aceite: vendedor dono do pedido e gestor/admin.
//   3. Encerram o pedido: vendedor dono e gestor/admin.
//   4. Reabrem: vendedor dono e gestor/admin, com motivo.
//
// A leitura da situação fica em fechamento_situacao.js (hook separado, para cada arquivo ficar
// pequeno). Toda a lógica é INLINE nos callbacks: o JSVM do PocketBase executa cada callback
// em pool separado e não enxerga funções de topo (lição da v0.0.146, pegada pelo validador de
// integração do Skip nesta task).
// As rotas ficam na raiz, não sob /backend/v1.

// ================================================================ 1. REGISTRAR O ACEITE FINAL

routerAdd('POST', '/fechamento/aceite', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para registrar o aceite.' })

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const pedidoId = String(body.pedido || '').trim()
  const aceiteDe = String(body.aceite_de || '').trim()
  const aceiteEmail = String(body.aceite_email_de || '').trim()
  const aceiteEm = String(body.aceite_em || '').trim()
  const trecho = String(body.aceite_trecho || '').trim()
  const forma = String(body.aceite_forma || 'email').trim()

  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })
  if (!aceiteDe) {
    return e.json(400, { error: 'Informe de quem do lado do cliente veio a confirmação.' })
  }
  if (!aceiteEm) {
    return e.json(400, { error: 'Informe a data em que o cliente confirmou.' })
  }
  if (trecho.length < 10) {
    return e.json(400, {
      error:
        'Cole o trecho da mensagem do cliente (pelo menos 10 caracteres) — é ele que serve de prova do aceite.',
      faltas: [],
    })
  }
  if (forma !== 'email') {
    return e.json(400, {
      error: 'A forma definida para o aceite é e-mail. Se quiser outra, é decisão do Fábio.',
    })
  }

  // ---- pedido e permissão (só o dono, gestor ou admin)
  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  if (pedido.getBool('arquivado') === true) {
    return e.json(410, { error: 'Este pedido está arquivado e não pode ser fechado.' })
  }
  const papel = String(auth.get('role') || '')
  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = !!vendedorId && vendedorId === auth.id
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && !ehDono) {
    return e.json(403, {
      error:
        'Este pedido é de outro vendedor. Só o vendedor dono, o gestor ou o administrador podem registrar o aceite.',
    })
  }

  const seg = String(pedidoId).replace(/'/g, "\\'")

  // ---- IDEMPOTENTE: já existe aceite vivo? devolve o existente, não cria outro
  let existente = null
  try {
    const fs = $app.findRecordsByFilter(
      'fechamentos',
      "pedido_id = '" + seg + "'",
      '-created',
      50,
      0,
    )
    for (const f of fs) {
      const est = f.getString('estado')
      if (est === 'encerrado' || est === 'reaberto') continue
      if (f.getString('aceite_em')) {
        existente = f
        break
      }
    }
  } catch (_) {}

  if (existente) {
    return e.json(200, {
      ok: true,
      ja_registrado: true,
      fechamento_id: existente.getString('fechamento_id'),
      estado: existente.getString('estado'),
      mensagem:
        'Este pedido já tem o aceite final registrado (' +
        existente.getString('fechamento_id') +
        '), de ' +
        existente.getString('aceite_de') +
        '. Nada foi criado de novo.',
    })
  }

  const dAceite = new Date(aceiteEm.replace(' ', 'T'))
  if (isNaN(dAceite.getTime())) {
    return e.json(400, { error: 'Data do aceite inválida. Use o formato AAAA-MM-DD.' })
  }
  if (dAceite.getTime() > new Date().getTime() + 86400000) {
    return e.json(400, { error: 'A data do aceite não pode estar no futuro.' })
  }

  // ---- proposta viva do pedido (o fechamento guarda qual versão foi aceita)
  let proposta = null
  try {
    const props = $app.findRecordsByFilter(
      'propostas',
      "pedido_id = '" + seg + "' && substituido_por = ''",
      '-versao',
      10,
      0,
    )
    for (const p of props) {
      if (p.getString('estado') === 'substituida') continue
      proposta = p
      break
    }
  } catch (_) {}

  // ---- número FECH-<ano>-<sequência>, calculado do que já existe
  const ano = new Date().getFullYear()
  let maior = 0
  try {
    const todos = $app.findRecordsByFilter('fechamentos', '', '-created', 500, 0)
    for (const r of todos) {
      const id = String(r.getString('fechamento_id') || '')
      const m = id.match(/FECH-(\d{4})-(\d+)/)
      if (m && Number(m[1]) === ano) {
        const n = Number(m[2])
        if (n > maior) maior = n
      }
    }
  } catch (_) {}
  const seq = String(maior + 1)
  const fechId = 'FECH-' + ano + '-' + (seq.length < 4 ? ('0000' + seq).slice(-4) : seq)

  let vendedorNome = ''
  if (vendedorId) {
    try {
      vendedorNome = $app.findRecordById('users', vendedorId).getString('name') || ''
    } catch (_) {}
  }

  const col = $app.findCollectionByNameOrId('fechamentos')
  const f = new Record(col)
  f.set('fechamento_id', fechId)
  f.set('pedido_id', pedidoId)
  f.set(
    'cliente_nome',
    pedido.getString('nome_fantasia') ||
      pedido.getString('razao_social') ||
      pedido.getString('empresa') ||
      '',
  )
  if (proposta) {
    f.set('proposta_id', proposta.getString('proposta_id'))
    f.set('proposta_versao', proposta.getInt('versao') || 1)
  }
  f.set('aceite_de', aceiteDe)
  f.set('aceite_email_de', aceiteEmail)
  f.set('aceite_em', dAceite.toISOString())
  f.set('aceite_forma', 'email')
  f.set('aceite_trecho', trecho)
  f.set('aceite_registrado_por_id', auth.id)
  f.set('aceite_registrado_por', auth.getString('name') || auth.getString('email') || '')
  f.set('aceite_registrado_em', new Date().toISOString())
  f.set('estado', 'aceite_registrado')
  if (vendedorId) f.set('vendedor_id', vendedorId)
  f.set('vendedor_nome', vendedorNome)

  try {
    $app.save(f)
  } catch (err) {
    console.error('fechamento/aceite: falha ao gravar', err)
    return e.json(500, {
      error: 'Não consegui gravar o aceite. Tente de novo; se continuar, avise o administrador.',
    })
  }

  // ---- trilha obrigatória: falha de log NÃO conclui (RN-2.017)
  try {
    const colA = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(colA)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', auth.id)
    ev.set('ator_nome', auth.getString('name') || auth.getString('email') || '')
    ev.set('ator_papel', papel || 'sem papel')
    ev.set('acao', 'registrar_aceite_final')
    ev.set('campo', 'aceite_em')
    ev.set('antes', '')
    ev.set('depois', aceiteEm)
    ev.set(
      'motivo',
      'Aceite por e-mail, de ' + aceiteDe + (aceiteEmail ? ' (' + aceiteEmail + ')' : ''),
    )
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', pedidoId)
    $app.save(ev)
  } catch (errT) {
    return e.json(500, {
      error:
        'O aceite foi gravado (' +
        fechId +
        '), mas a trilha falhou. Não trate como concluído sem conferir a Trilha.',
      fechamento_id: fechId,
    })
  }

  return e.json(200, {
    ok: true,
    ja_registrado: false,
    fechamento_id: fechId,
    estado: 'aceite_registrado',
    mensagem:
      'Aceite final registrado em ' + fechId + ', de ' + aceiteDe + '. Ainda não encerra o pedido.',
  })
})

// ================================================================ 2. ENCERRAR O PEDIDO

routerAdd('POST', '/fechamento/encerrar', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para encerrar.' })

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const pedidoId = String(body.pedido || '').trim()
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })

  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  if (pedido.getBool('arquivado') === true) {
    return e.json(410, { error: 'Este pedido está arquivado e não pode ser fechado.' })
  }
  const papel = String(auth.get('role') || '')
  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = !!vendedorId && vendedorId === auth.id
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && !ehDono) {
    return e.json(403, {
      error:
        'Este pedido é de outro vendedor. Só o vendedor dono, o gestor ou o administrador podem encerrar.',
    })
  }

  const seg = String(pedidoId).replace(/'/g, "\\'")

  // ---- IDEMPOTENTE: já encerrado? devolve o mesmo
  let encerrado = null
  let vivo = null
  try {
    const fs = $app.findRecordsByFilter(
      'fechamentos',
      "pedido_id = '" + seg + "'",
      '-created',
      50,
      0,
    )
    for (const f of fs) {
      const est = f.getString('estado')
      if (est === 'encerrado' && !encerrado) encerrado = f
      if (est === 'aceite_registrado' && !vivo) vivo = f
    }
  } catch (_) {}

  if (encerrado) {
    return e.json(200, {
      ok: true,
      ja_encerrado: true,
      fechamento_id: encerrado.getString('fechamento_id'),
      encerrado_em: encerrado.getString('encerrado_em'),
      mensagem:
        'Este pedido já está encerrado (' +
        encerrado.getString('fechamento_id') +
        '), por ' +
        encerrado.getString('encerrado_por') +
        '. Nada foi duplicado.',
    })
  }

  // ---- A TRAVA: o que falta para fechar, na mesma régua que a tela mostra
  const faltas = []
  if (!vivo) {
    faltas.push({
      codigo: 'aceite_ausente',
      texto: 'o aceite final ainda não foi registrado',
      dono: 'Vendedor do pedido',
    })
  }

  // dinheiro: cobrança sem pagamento confirmado, ou pagamento divergente
  let cobranca = null
  try {
    const cobs = $app.findRecordsByFilter(
      'cobrancas',
      "pedido_id = '" + seg + "'",
      '-created',
      20,
      0,
    )
    for (const c of cobs) {
      if (c.getString('estado') !== 'isenta') {
        cobranca = c
        break
      }
    }
  } catch (_) {
    cobranca = null
  }
  if (cobranca) {
    const est = cobranca.getString('estado')
    const cobrado = Number(cobranca.get('valor')) || 0
    if (est !== 'confirmada' && est !== 'paga') {
      faltas.push({
        codigo: 'pagamento_pendente',
        texto:
          'a amostra ' +
          (cobranca.getString('cobranca_id') || '') +
          ' está ' +
          (est || 'sem estado') +
          ' — o pagamento não está confirmado',
        dono: 'Financeiro',
      })
    }
    let pago = 0
    let temMov = false
    try {
      const movs = $app.findRecordsByFilter(
        'movimentos_cobranca',
        "cobranca_id = '" + String(cobranca.getString('cobranca_id')).replace(/'/g, "\\'") + "'",
        'created',
        50,
        0,
      )
      for (const m of movs) {
        if (m.getString('tipo') === 'pagamento') {
          pago += Number(m.get('valor')) || 0
          temMov = true
        }
      }
    } catch (_) {}
    if (!temMov) {
      const vp = Number(cobranca.get('valor_pago')) || 0
      if (vp > 0) {
        pago = vp
        temMov = true
      }
    }
    if (temMov && Math.abs(pago - cobrado) > 0.009) {
      faltas.push({
        codigo: 'pagamento_divergente',
        texto:
          'o pagamento da amostra divergiu: cobrado R$ ' +
          cobrado.toFixed(2).replace('.', ',') +
          ' e recebido R$ ' +
          pago.toFixed(2).replace('.', ',') +
          ' — a diferença precisa de dono antes de encerrar',
        dono: 'Financeiro',
      })
    }
  }

  // áreas: atraso ou responsável que não é pessoa
  let handoffs = []
  try {
    handoffs = $app.findRecordsByFilter(
      'handoffs',
      "pedido_id = '" + seg + "' && arquivado != true",
      'area',
      100,
      0,
    )
  } catch (_) {
    handoffs = []
  }
  const agoraMs = new Date().getTime()
  const porArea = {}
  for (const h of handoffs) {
    const cod = h.getString('area')
    const atual = porArea[cod]
    if (!atual) {
      porArea[cod] = h
      continue
    }
    const dh =
      new Date(
        String(h.getString('enviado_em') || h.getString('created')).replace(' ', 'T'),
      ).getTime() || 0
    const da =
      new Date(
        String(atual.getString('enviado_em') || atual.getString('created')).replace(' ', 'T'),
      ).getTime() || 0
    if (dh > da) porArea[cod] = h
  }
  for (const cod of Object.keys(porArea)) {
    const h = porArea[cod]
    const nome = h.getString('area_nome') || cod
    const resp = String(h.getString('responsavel') || '')
    const n = resp.toLowerCase().trim()
    const semResp =
      !n ||
      n.indexOf('teste') >= 0 ||
      n.indexOf('a definir') >= 0 ||
      n.indexOf('sem nome') >= 0 ||
      n.indexOf('exemplo') >= 0
    if (semResp) {
      faltas.push({
        codigo: 'area_sem_responsavel',
        texto:
          'o encaminhamento ao ' +
          nome +
          ' está sem responsável real' +
          (resp ? ' (cadastro com texto de teste)' : ''),
        dono: 'Fábio (cadastro das áreas)',
      })
    }
    const prazo = h.getString('prazo_em')
    if (prazo) {
      const d = new Date(String(prazo).replace(' ', 'T')).getTime()
      if (!isNaN(d) && d < agoraMs) {
        faltas.push({
          codigo: 'area_atrasada',
          texto: 'o encaminhamento ao ' + nome + ' está com o prazo vencido',
          dono: resp || 'gestor + dono da área',
        })
      }
    }
  }

  if (faltas.length > 0) {
    try {
      const colA = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(colA)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth.id)
      ev.set('ator_nome', auth.getString('name') || auth.getString('email') || '')
      ev.set('ator_papel', papel || 'sem papel')
      ev.set('acao', 'encerrar_pedido')
      ev.set('campo', 'estado')
      ev.set('antes', vivo ? 'aceite_registrado' : 'em_andamento')
      ev.set('depois', 'negado')
      ev.set(
        'motivo',
        'Faltas: ' +
          faltas
            .map(function (x) {
              return x.texto
            })
            .join(' | '),
      )
      ev.set('versao', 0)
      ev.set('resultado', 'negado')
      ev.set('pedido_id_ref', pedidoId)
      $app.save(ev)
    } catch (_) {}
    return e.json(409, {
      error:
        'Ainda não é possível encerrar este pedido: ' +
        faltas
          .map(function (x) {
            return x.texto
          })
          .join('; ') +
        '.',
      faltas: faltas,
    })
  }

  // ---- fotografia do momento: valor conferido, desconto abatido e áreas
  let valorConf = 0
  try {
    const props = $app.findRecordsByFilter(
      'propostas',
      "pedido_id = '" + seg + "' && substituido_por = ''",
      '-versao',
      10,
      0,
    )
    for (const p of props) {
      let o = p.get('totais')
      if (typeof o === 'string') {
        try {
          o = JSON.parse(o)
        } catch (_) {
          o = null
        }
      }
      if (o && typeof o === 'object') {
        const v = Number(o.total_geral || o.total || 0)
        if (v > 0) {
          valorConf = v
          break
        }
      }
    }
  } catch (_) {}
  let desconto = 0
  try {
    const cobs = $app.findRecordsByFilter(
      'cobrancas',
      "pedido_id = '" + seg + "'",
      '-created',
      20,
      0,
    )
    for (const c of cobs) {
      if (c.getBool('reembolso_previsto') === true) {
        desconto = Number(c.get('valor_pago')) || Number(c.get('valor')) || 0
        if (desconto > 0) break
      }
    }
  } catch (_) {}
  const areasConf = []
  try {
    const vistos = {}
    for (const h of handoffs) {
      const cod = h.getString('area')
      if (vistos[cod]) continue
      vistos[cod] = true
      areasConf.push({
        area: cod,
        nome: h.getString('area_nome') || cod,
        responsavel: h.getString('responsavel') || '',
        estado: h.getString('estado') || '',
      })
    }
  } catch (_) {}

  const agora = new Date().toISOString()
  vivo.set('estado', 'encerrado')
  vivo.set('encerrado_em', agora)
  vivo.set('encerrado_por_id', auth.id)
  vivo.set('encerrado_por', auth.getString('name') || auth.getString('email') || '')
  vivo.set('valor_conferido', valorConf)
  vivo.set('desconto_abatido', desconto)
  try {
    vivo.set('areas_conferidas', areasConf)
  } catch (_) {}

  try {
    $app.save(vivo)
  } catch (err) {
    console.error('fechamento/encerrar: falha ao gravar', err)
    return e.json(500, {
      error: 'Não consegui encerrar o pedido. Tente de novo; se continuar, avise o administrador.',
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
    ev.set('ator_nome', auth.getString('name') || auth.getString('email') || '')
    ev.set('ator_papel', papel || 'sem papel')
    ev.set('acao', 'encerrar_pedido')
    ev.set('campo', 'estado')
    ev.set('antes', 'aceite_registrado')
    ev.set('depois', 'encerrado')
    ev.set('motivo', 'Fechamento com aceite de ' + vivo.getString('aceite_de'))
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', pedidoId)
    $app.save(ev)
  } catch (errT) {
    return e.json(500, {
      error:
        'O pedido foi marcado como encerrado (' +
        vivo.getString('fechamento_id') +
        '), mas a trilha falhou. Confira a Trilha antes de considerar concluído.',
      fechamento_id: vivo.getString('fechamento_id'),
    })
  }

  return e.json(200, {
    ok: true,
    ja_encerrado: false,
    fechamento_id: vivo.getString('fechamento_id'),
    estado: 'encerrado',
    mensagem: 'Pedido encerrado em ' + vivo.getString('fechamento_id') + '.',
    valor_conferido: valorConf,
    desconto_abatido: desconto,
  })
})

// ================================================================ 3. REABRIR

routerAdd('POST', '/fechamento/reabrir', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para reabrir.' })

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (_) {
    body = {}
  }
  const pedidoId = String(body.pedido || '').trim()
  const motivo = String(body.motivo || '').trim()
  if (!pedidoId) return e.json(400, { error: 'Informe o pedido.' })
  if (motivo.length < 10) {
    return e.json(400, {
      error:
        'Reabrir exige motivo, com pelo menos 10 caracteres — é ele que explica por que o pedido volta.',
    })
  }

  let pedido = null
  try {
    pedido = $app.findFirstRecordByData('pedidos', 'pedido_id', pedidoId)
  } catch (_) {
    return e.json(404, { error: 'Pedido não encontrado: ' + pedidoId })
  }
  const papel = String(auth.get('role') || '')
  const vendedorId = pedido.getString('vendedor_id')
  const ehDono = !!vendedorId && vendedorId === auth.id
  const veTudo = papel === 'gestor' || papel === 'admin'
  if (!veTudo && !ehDono) {
    return e.json(403, {
      error:
        'Este pedido é de outro vendedor. Só o vendedor dono, o gestor ou o administrador podem reabrir.',
    })
  }

  const seg = String(pedidoId).replace(/'/g, "\\'")
  let encerrado = null
  try {
    const fs = $app.findRecordsByFilter(
      'fechamentos',
      "pedido_id = '" + seg + "'",
      '-created',
      50,
      0,
    )
    for (const f of fs) {
      if (f.getString('estado') === 'encerrado') {
        encerrado = f
        break
      }
    }
  } catch (_) {}

  if (!encerrado) {
    return e.json(400, { error: 'Este pedido não está encerrado — não há o que reabrir.' })
  }

  const agora = new Date().toISOString()
  encerrado.set('estado', 'reaberto')
  encerrado.set('motivo_reabertura', motivo)
  encerrado.set('reaberto_em', agora)
  encerrado.set('reaberto_por', auth.getString('name') || auth.getString('email') || '')
  try {
    $app.save(encerrado)
  } catch (err) {
    console.error('fechamento/reabrir: falha ao gravar', err)
    return e.json(500, {
      error: 'Não consegui reabrir. Tente de novo; se continuar, avise o administrador.',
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
    ev.set('ator_nome', auth.getString('name') || auth.getString('email') || '')
    ev.set('ator_papel', papel || 'sem papel')
    ev.set('acao', 'reabrir_fechamento')
    ev.set('campo', 'estado')
    ev.set('antes', 'encerrado')
    ev.set('depois', 'reaberto')
    ev.set('motivo', motivo)
    ev.set('versao', 0)
    ev.set('resultado', 'permitido')
    ev.set('pedido_id_ref', pedidoId)
    $app.save(ev)
  } catch (errT) {
    return e.json(500, { error: 'O pedido foi reaberto, mas a trilha falhou. Confira a Trilha.' })
  }

  return e.json(200, {
    ok: true,
    fechamento_id: encerrado.getString('fechamento_id'),
    estado: 'reaberto',
    mensagem:
      'Pedido reaberto. O fechamento ' +
      encerrado.getString('fechamento_id') +
      ' fica no histórico com o seu motivo; um novo fechamento começa do aceite.',
  })
})
