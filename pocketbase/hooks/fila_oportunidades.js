// pocketbase/hooks/fila_oportunidades.js
// T-F4-001 (SPEC-4-001) — FILA DE OPORTUNIDADES (CA-4-001 / CA-4-002).
// Rota server-side GET /fila-oportunidades: devolve as oportunidades enviadas que
// estão aguardando desfecho, com idade, prazo e atraso calculados AQUI (servidor), não na tela.
//
// POR QUE SERVIDOR: a idade e o atraso precisam ser os mesmos para todo mundo, e o vendedor
// não pode receber a oportunidade de outro nem por engano de filtro na tela. A permissão é
// aplicada aqui e reforçada pela RLS da coleção.
//
// VISIBILIDADE (decisão do champion, 26/11/2026):
//   gestor/admin → todas as oportunidades;
//   vendedor     → só as dele.
//
// SLA: lido do registro (`sla_dias` gravado na criação), nunca recalculado com o SLA de hoje —
// mudar o SLA depois não reescreve o passado.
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

  // SLA vigente (só para exibir no cabeçalho da tela)
  let slaVigente = 3
  try {
    const cfg = $app.findFirstRecordByData('config_followup', 'chave', 'followup')
    slaVigente = cfg.getInt('sla_dias') || 3
  } catch (_) {
    slaVigente = 3
  }

  // Pedido de prova nunca aparece na tela do champion (lição T-F3-005/T-F3-008).
  // Olha o prefixo do número E o próprio pedido (tag `limpeza-prova` / intenção `teste`),
  // que é como a fila de pendências já filtra — pedido de ensaio não polui a fila real.
  function ehPedidoDeProva(pedidoRef) {
    const p = String(pedidoRef || '').toUpperCase()
    if (!p) return false
    if (
      p.indexOf('PROVA') === 0 ||
      p.indexOf('DEMO') === 0 ||
      p.indexOf('CP-F') === 0 ||
      p.indexOf('LIMPEZA') === 0 ||
      p.indexOf('TESTE') === 0
    ) {
      return true
    }
    try {
      const ped = $app.findFirstRecordByData('pedidos', 'pedido_id', String(pedidoRef))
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

  const agora = new Date()
  const msDia = 24 * 60 * 60 * 1000
  const itens = []

  let followups = []
  try {
    followups = $app.findRecordsByFilter('followups', "estado = 'aberta'", 'prazo_em', 500, 0)
  } catch (err) {
    return e.json(500, {
      error: 'Falha ao consultar a fila de oportunidades.',
      detalhe: String(err),
    })
  }

  for (const f of followups) {
    // visibilidade: vendedor só as dele (mesma regra da RLS, aplicada explicitamente)
    if (!veTudo && f.getString('vendedor_id') !== meuId) continue
    if (ehPedidoDeProva(f.getString('pedido_id'))) continue
    if (ehClienteDeProva(f.getString('cliente_nome'))) continue

    const envioId = f.getString('envio_id')
    // envio confirmado, falhou ou marcado como duplicado saiu do desfecho pendente — a
    // oportunidade não fica na fila pedindo uma ação que já aconteceu.
    let env = null
    try {
      env = $app.findFirstRecordByData('envios', 'envio_id', envioId)
    } catch (_) {
      env = null
    }
    if (env) {
      const estadoEnvio = env.getString('estado')
      if (estadoEnvio !== 'enviado') continue
      if (String(env.getString('observacoes') || '').indexOf('DUPLICADO') >= 0) continue
    }

    const enviadoEmStr = String(f.getString('enviado_em') || '').replace(' ', 'T')
    const enviadoEm = new Date(enviadoEmStr)
    const base = isNaN(enviadoEm.getTime()) ? agora : enviadoEm
    const prazoStr = String(f.getString('prazo_em') || '').replace(' ', 'T')
    const prazoEm = new Date(prazoStr)
    const prazoOk = !isNaN(prazoEm.getTime())
    const slaDias = f.getInt('sla_dias') || slaVigente

    const idadeDias = Math.floor((agora.getTime() - base.getTime()) / msDia)
    const diasParaPrazo = prazoOk ? Math.floor((prazoEm.getTime() - agora.getTime()) / msDia) : 0
    // atrasada = passou do prazo (o dia do prazo ainda não conta como atraso)
    const atrasada = prazoOk && agora.getTime() > prazoEm.getTime()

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
      envio_id: envioId,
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

  // ordenação: atrasadas primeiro, depois as mais antigas
  itens.sort(function (a, b) {
    if (a.atrasada !== b.atrasada) return a.atrasada ? -1 : 1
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
    orfaos: orfaos,
    itens: itens,
  })
})
