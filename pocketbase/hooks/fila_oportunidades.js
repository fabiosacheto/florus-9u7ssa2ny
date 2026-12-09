// pocketbase/hooks/fila_oportunidades.js
// T-F4-001 + T-F4-002 (SPEC-4-001) — FILA DE OPORTUNIDADES.
// Rota server-side GET /fila-oportunidades: devolve as oportunidades enviadas que ainda aguardam
// desfecho, com idade, prazo e atraso calculados AQUI (servidor), não na tela.
//
// POR QUE SERVIDOR: a idade e o atraso precisam ser os mesmos para todo mundo, e o vendedor não
// pode receber a oportunidade de outro nem por engano de filtro na tela. A permissão é aplicada
// aqui e reforçada pela RLS da coleção.
//
// VISIBILIDADE (decisão do champion, 26/11/2026):
//   gestor/admin → todas as oportunidades;
//   vendedor     → só as dele.
//
// SLA: lido do registro (`sla_dias` gravado na criação), nunca recalculado com o SLA de hoje —
// mudar o SLA depois não reescreve o passado. Adiar (T-F4-002) muda `prazo_em` e conta
// `adiamentos`, sem tocar no `sla_dias` original.
//
// LEMBRETE (T-F4-002): `?resumo=1` devolve SÓ os contadores — é o que o aviso do menu usa.
// Decisão do champion: lembrete só na tela, sem e-mail e sem WhatsApp.
//
// O QUE ESTA ROTA NÃO FAZ: não envia mensagem, não altera nada (leitura pura), não fecha
// oportunidade. O follow-up organiza; quem age é o vendedor.
//
// LIÇÃO JSVM: tudo INLINE no handler.

routerAdd('GET', '/fila-oportunidades', (e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  if (!papel) {
    return e.json(401, { error: 'Faça login para abrir a fila de oportunidades.' })
  }
  if (papel !== 'gestor' && papel !== 'admin' && papel !== 'vendedor') {
    return e.json(403, { error: 'Seu papel não tem acesso à fila de oportunidades.' })
  }
  const meuId = auth.id
  const veTudo = papel === 'gestor' || papel === 'admin'

  function qget(nome, padrao) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined || v === '' ? padrao : v
    } catch (_) {
      return padrao
    }
  }
  const somenteAtrasadas = String(qget('atrasadas', '')).toLowerCase() === '1'
  const somenteResumo = String(qget('resumo', '')).toLowerCase() === '1'

  // SLA vigente (para o cabeçalho da tela e para o aviso do menu)
  let slaVigente = 3
  try {
    const cfg = $app.findFirstRecordByData('config_followup', 'chave', 'followup')
    slaVigente = cfg.getInt('sla_dias') || 3
  } catch (_) {
    slaVigente = 3
  }

  // Pedido de prova nunca aparece na tela do champion (lição T-F3-005/T-F3-008).
  //
  // T-F5-08 (09/12/2026) — DOIS AUMENTOS, com defeito medido na tela dele:
  //   (1) o prefixo `CICLO` faltava na lista. Os pedidos de ciclo de demonstração
  //       (CICLO-F4-008, CICLO-T506...) entravam na Fila como oportunidade real;
  //   (2) o pedido ARQUIVADO continuava na Fila. O champion arquiva o pedido para tirar
  //       da lista — e a oportunidade dele seguia contando no menu e aparecendo na tela.
  //       Medido em 09/12: 6 das 8 abertas eram de pedidos arquivados.
  // A MESMA função serve à lista e ao contador do menu: número do menu não pode discordar
  // da lista que o vendedor abre.
  function ehPedidoDeProva(pedidoRef) {
    const p = String(pedidoRef || '').toUpperCase()
    if (!p) return false
    if (
      p.indexOf('PROVA') === 0 ||
      p.indexOf('DEMO') === 0 ||
      p.indexOf('CP-F') === 0 ||
      p.indexOf('LIMPEZA') === 0 ||
      p.indexOf('TESTE') === 0 ||
      p.indexOf('CICLO') === 0 ||
      p.indexOf('T50') === 0
    ) {
      return true
    }
    try {
      const ped = $app.findFirstRecordByData('pedidos', 'pedido_id', String(pedidoRef))
      // pedido arquivado saiu da operação: a oportunidade dele não é mais trabalho de ninguém
      if (ped.get('arquivado') === true) return true
      const tags = String(ped.getString('tags') || '')
      const intencao = String(ped.getString('intencao') || '')
      const cliente = String(ped.getString('razao_social') || '').toUpperCase()
      if (
        tags.indexOf('limpeza-prova') >= 0 ||
        intencao === 'teste' ||
        cliente.indexOf('PROVA') === 0
      )
        return true
    } catch (_) {
      return false
    }
    return false
  }

  // Ensaio identificado pelo próprio nome do cliente no envio (ex.: "PROVA T-F3-008 (ensaio)").
  function ehClienteDeProva(nome) {
    const n = String(nome || '').toUpperCase()
    return (
      n.indexOf('PROVA') === 0 ||
      n.indexOf('DEMO') === 0 ||
      n.indexOf('ENSAIO') >= 0 ||
      n.indexOf('TESTE') === 0
    )
  }

  // Uma oportunidade "viva na fila": aberta, visível ao usuário, de pedido real e cujo envio
  // ainda está aguardando desfecho. É a MESMA regra para a lista e para o contador do menu —
  // número do menu nunca pode discordar da lista que o vendedor abre.
  function viva(f) {
    if (!veTudo && f.getString('vendedor_id') !== meuId) return false
    if (ehPedidoDeProva(f.getString('pedido_id'))) return false
    if (ehClienteDeProva(f.getString('cliente_nome'))) return false
    let env = null
    try {
      env = $app.findFirstRecordByData('envios', 'envio_id', f.getString('envio_id'))
    } catch (_) {
      env = null
    }
    if (env) {
      if (env.getString('estado') !== 'enviado') return false
      if (String(env.getString('observacoes') || '').indexOf('DUPLICADO') >= 0) return false
    }
    return true
  }

  const agora = new Date()
  const msDia = 24 * 60 * 60 * 1000

  let followups = []
  try {
    followups = $app.findRecordsByFilter('followups', "estado = 'aberta'", 'prazo_em', 500, 0)
  } catch (err) {
    return e.json(500, {
      error: 'Falha ao consultar a fila de oportunidades.',
      detalhe: String(err),
    })
  }

  // ---- contadores (lista e menu usam o mesmo cálculo) ----
  let abertasTotal = 0
  let vencidasTotal = 0
  let hojeTotal = 0
  for (const f of followups) {
    if (!viva(f)) continue
    abertasTotal++
    const prazo = new Date(String(f.getString('prazo_em') || '').replace(' ', 'T'))
    if (isNaN(prazo.getTime())) continue
    const dias = Math.floor((prazo.getTime() - agora.getTime()) / msDia)
    if (agora.getTime() > prazo.getTime()) vencidasTotal++
    else if (dias <= 0) hojeTotal++
  }

  // `?resumo=1`: o menu precisa do número, não do dado do cliente.
  if (somenteResumo) {
    return e.json(200, {
      visao: veTudo ? 'todas' : 'minhas',
      abertas: abertasTotal,
      vencidas: vencidasTotal,
      vence_hoje: hojeTotal,
      sla_vigente: slaVigente,
    })
  }

  const itens = []
  for (const f of followups) {
    if (!viva(f)) continue

    const enviadoEmStr = String(f.getString('enviado_em') || '').replace(' ', 'T')
    const enviadoEm = new Date(enviadoEmStr)
    const base = isNaN(enviadoEm.getTime()) ? agora : enviadoEm
    const prazoStr = String(f.getString('prazo_em') || '').replace(' ', 'T')
    const prazoEm = new Date(prazoStr)
    const prazoOk = !isNaN(prazoEm.getTime())
    const slaDias = f.getInt('sla_dias') || slaVigente

    const idadeDias = Math.floor((agora.getTime() - base.getTime()) / msDia)
    const diasParaPrazo = prazoOk ? Math.floor((prazoEm.getTime() - agora.getTime()) / msDia) : 0
    const atrasada = prazoOk && agora.getTime() > prazoEm.getTime()
    const venceHoje = prazoOk && !atrasada && diasParaPrazo <= 0

    if (somenteAtrasadas && !atrasada) continue

    const vendedorId = f.getString('vendedor_id') || ''
    let vendedorNome = f.getString('vendedor_nome') || ''
    if (!vendedorNome && vendedorId) {
      try {
        const u = $app.findRecordById('_pb_users_auth_', vendedorId)
        vendedorNome = u.getString('name') || u.getString('email') || ''
      } catch (_) {}
    }

    itens.push({
      followup_id: f.getString('followup_id'),
      record_id: f.id,
      envio_id: f.getString('envio_id'),
      pedido_id: f.getString('pedido_id') || '',
      cliente_nome: f.getString('cliente_nome') || '',
      documento_id: f.getString('documento_id') || '',
      documento_versao: f.getInt('documento_versao') || 0,
      canal: f.getString('canal') || '',
      destinatario: f.getString('destinatario') || '',
      proxima_acao: f.getString('proxima_acao') || '',
      vendedor_id: vendedorId,
      vendedor_nome: vendedorNome,
      sla_dias: slaDias,
      enviado_em: base.toISOString().slice(0, 10),
      prazo_em: prazoOk ? prazoEm.toISOString().slice(0, 10) : '',
      idade_dias: idadeDias,
      dias_para_prazo: diasParaPrazo,
      atrasada: atrasada,
      vence_hoje: venceHoje,
      adiamentos: f.getInt('adiamentos') || 0,
      ultimo_motivo: f.getString('motivo_ultima_transicao') || '',
      origem: f.getString('origem') || '',
    })
  }

  // ---- envios sem próxima ação: pendência nomeada com dono (SPEC, caminho de falha) ----
  const orfaos = []
  try {
    const envios = $app.findRecordsByFilter('envios', "estado = 'enviado'", '-created', 500, 0)
    for (const env of envios) {
      const envioId = env.getString('envio_id')
      if (ehPedidoDeProva(env.getString('pedido_id'))) continue
      if (ehClienteDeProva(env.getString('cliente_nome'))) continue
      let tem = null
      try {
        tem = $app.findFirstRecordByData('followups', 'envio_id', envioId)
      } catch (_) {
        tem = null
      }
      if (tem) continue
      const vendedorId = env.getString('vendedor_id') || ''
      if (!veTudo && vendedorId !== meuId) continue
      orfaos.push({
        envio_id: envioId,
        documento_id: env.getString('documento_id') || '',
        cliente_nome: env.getString('cliente_nome') || '',
        pedido_id: env.getString('pedido_id') || '',
        destinatario: env.getString('destinatario') || '',
        vendedor_nome: env.getString('vendedor_nome') || '',
        dono: env.getString('vendedor_nome') || 'gestor/admin',
        pendencia: 'Envio registrado sem próxima ação',
      })
    }
  } catch (_) {}

  // ordenação: atrasadas primeiro, depois as que vencem hoje, depois as mais antigas
  itens.sort(function (a, b) {
    if (a.atrasada !== b.atrasada) return a.atrasada ? -1 : 1
    if (a.vence_hoje !== b.vence_hoje) return a.vence_hoje ? -1 : 1
    return b.idade_dias - a.idade_dias
  })

  return e.json(200, {
    sla_vigente: slaVigente,
    papel: papel,
    visao: veTudo ? 'todas' : 'minhas',
    total: itens.length,
    atrasadas: itens.filter(function (i) {
      return i.atrasada
    }).length,
    vencem_hoje: itens.filter(function (i) {
      return i.vence_hoje
    }).length,
    abertas: abertasTotal,
    vencidas: vencidasTotal,
    orfaos: orfaos,
    itens: itens,
  })
})
