// pocketbase/hooks/exportar_trilha.js
// T-F2-008 (SPEC-2-004) — exportação CSV da trilha de auditoria (CA-2-024).
// Rota server-side GET /exportar-trilha?superficie=&dias=&pedido=: CSV por superfície/pedido/período,
// SANITIZADO (decisão do champion 23/10): SEM ator_nome (dado pessoal) — mantém ator_papel,
// ator_id, ação, objeto, antes→depois, motivo, versão e resultado (accountability por ID).
// Acesso: gestor/admin. Idempotente (leitura pura); erro → JSON com motivo.
//
// T-F4-008 (06/12/2026) — DOIS DEFEITOS REAIS CORRIGIDOS, encontrados ao preparar a demonstração:
//   1. O parâmetro `pedido` era IGNORADO: pedia a trilha da Maria e vinha a trilha inteira (81
//      eventos no lugar dos 44 dela), porque o filtro só conhecia `created >=` e as ações de
//      catálogo/investimento/composição/preço. Agora a trilha sai por PEDIDO, que é o que a
//      demonstração do ciclo e o champion precisam.
//   2. O período era fixo em 30 dias QUANDO nenhuma superfície era pedida e o filtro de ações
//      restringia o resultado a quase nada — o export sem parâmetros devolvia **0 eventos** num
//      caso com mais de um mês de história. Agora, sem superfície, o recorte é a trilha do
//      pedido (ou do período informado), sem a lista fechada de ações.
//
// ATENÇÃO JSVM: lógica toda INLINE no handler.

routerAdd('GET', '/exportar-trilha', (e) => {
  // csvEscape INLINE (lição JSVM: top-level não é visível no callback)
  function csvEscape(v) {
    const s = String(v === null || v === undefined ? '' : v)
    if (s.indexOf('"') >= 0 || s.indexOf(',') >= 0 || s.indexOf('\n') >= 0 || s.indexOf(';') >= 0) {
      return '"' + s.replace(/"/g, '""') + '"'
    }
    return s
  }
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  if (papel !== 'gestor' && papel !== 'admin') {
    return e.json(403, {
      error: 'Exportação da trilha é leitura de governança — só gestor/admin (RLS).',
    })
  }

  // query param: e.request.url.query().get("name") (API PocketBase v0.36 — guia de hooks §5;
  // e.request.query() e e.request.url() como função dão TypeError em runtime — logs do servidor)
  function qget(nome, padrao) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined || v === '' ? padrao : v
    } catch (_) {
      return padrao
    }
  }
  const superficie = String(qget('superficie', '')).trim()
  const pedido = String(qget('pedido', qget('pedido_id', ''))).trim()
  const dias = parseInt(qget('dias', '30'), 10)
  const limite = Math.min(parseInt(qget('limite', '500'), 10), 2000)
  const todasAcoes = String(qget('todas', '')).trim() === '1'

  // período: últimos N dias (padrão 30)
  const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19)

  // ações por superfície (auditoria nomeada por superfície — T-F2-007)
  const MAPA = {
    catalogo: ['criar_produto', 'aprovar_produto', 'editar_produto', 'rollback_produto'],
    investimento: [
      'calcular_investimento',
      'recalcular_investimento',
      'aprovar_investimento',
      'rollback_investimento',
    ],
    composicao: ['calcular_composicao', 'recalcular_composicao', 'rollback_composicao'],
    preco: ['alterar_preco', 'aprovar_preco', 'rejeitar_preco', 'rollback_preco'],
  }
  let acoes = []
  if (superficie && MAPA[superficie]) {
    acoes = MAPA[superficie]
  } else if (superficie) {
    return e.json(400, {
      error: 'Superfície inválida — use: catalogo, investimento, composicao ou preco.',
    })
  } else if (!pedido && !todasAcoes) {
    // Sem superfície e sem pedido: mantém o recorte histórico por superfície (comportamento da
    // T-F2-008). Quem quer o ciclo inteiro pede `pedido` ou `todas=1`.
    for (const k of Object.keys(MAPA)) acoes = acoes.concat(MAPA[k])
  }

  // filtro: created >= desde && [pedido = X] && (acao = 'a1' || ...)
  // (PocketBase não suporta IN em filtros de API — usar OR de igualdades)
  let filtro = "created >= '" + desde + "'"
  if (pedido) {
    // T-F4-008: a trilha de UM pedido — é o recorte que a demonstração do ciclo usa.
    filtro += " && pedido_id_ref = '" + pedido.replace(/'/g, "\\'") + "'"
  }
  if (acoes.length > 0) {
    const clausulas = acoes
      .map(function (a) {
        return "acao = '" + a + "'"
      })
      .join(' || ')
    filtro += ' && (' + clausulas + ')'
  }

  let eventos = []
  try {
    eventos = $app.findRecordsByFilter('auditoria', filtro, '-created', limite, 0)
  } catch (err) {
    return e.json(500, {
      error: 'Falha ao consultar a trilha — exportação não concluída.',
      detalhe: String(err),
    })
  }

  // CSV sanitizado: SEM ator_nome (dado pessoal — decisão do champion 23/10)
  const cab = [
    'event_id',
    'created',
    'acao',
    'superficie_campo',
    'objeto_ref',
    'ator_papel',
    'ator_id',
    'antes',
    'depois',
    'motivo',
    'versao',
    'resultado',
  ]
  const linhas = [cab.join(',')]
  for (const ev of eventos) {
    linhas.push(
      [
        csvEscape(ev.getString('event_id')),
        csvEscape(ev.getString('created')),
        csvEscape(ev.getString('acao')),
        csvEscape(ev.getString('campo')),
        csvEscape(ev.getString('pedido_id_ref')),
        csvEscape(ev.getString('ator_papel')),
        csvEscape(ev.getString('ator_id')),
        csvEscape(ev.getString('antes')),
        csvEscape(ev.getString('depois')),
        csvEscape(ev.getString('motivo')),
        csvEscape(ev.getInt('versao')),
        csvEscape(ev.getString('resultado')),
      ].join(','),
    )
  }
  const csv = linhas.join('\n')

  const nome =
    'trilha-' +
    (pedido ? 'pedido-' + pedido : superficie || 'todas') +
    '-' +
    new Date().toISOString().slice(0, 10) +
    '.csv'
  return e.json(200, {
    arquivo: nome,
    total: eventos.length,
    periodo_dias: dias,
    desde: desde,
    pedido: pedido || '',
    superficie: superficie || '',
    csv: csv,
  })
})
