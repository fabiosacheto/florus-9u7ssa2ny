// pocketbase/hooks/exportar_trilha.js
// T-F2-008 (SPEC-2-004) — exportação CSV da trilha de auditoria (CA-2-024).
// Rota server-side GET /exportar-trilha?superficie=&dias=: CSV por superfície/período,
// SANITIZADO (decisão do champion 23/10): SEM ator_nome (dado pessoal) — mantém ator_papel,
// ator_id, ação, objeto, antes→depois, motivo, versão e resultado (accountability por ID).
// Acesso: gestor/admin. Idempotente (leitura pura); erro → JSON com motivo.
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

  // query string: e.request.query() não existe nesta API (TypeError em runtime — log do servidor);
  // parse manual da raw query (padrão seguro, sem dependência de API de Request)
  const rawQuery = e.request.url().raw_query() || ''
  const params = {}
  for (const par of rawQuery.split('&')) {
    if (!par) continue
    const i = par.indexOf('=')
    if (i < 0) {
      params[par] = ''
      continue
    }
    params[decodeURIComponent(par.slice(0, i))] = decodeURIComponent(par.slice(i + 1))
  }
  const superficie = (params.superficie || '').trim()
  const dias = parseInt(params.dias || '30', 10)
  const limite = Math.min(parseInt(params.limite || '500', 10), 2000)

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
  } else {
    for (const k of Object.keys(MAPA)) acoes = acoes.concat(MAPA[k])
  }

  // montar filtro: acao IN (...) && created >= desde
  let filtro = "created >= '" + desde + "'"
  if (acoes.length > 0) {
    const lista = acoes
      .map(function (a) {
        return "'" + a + "'"
      })
      .join(', ')
    filtro += ' && acao IN (' + lista + ')'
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
    'trilha-' + (superficie || 'todas') + '-' + new Date().toISOString().slice(0, 10) + '.csv'
  return e.json(200, {
    arquivo: nome,
    total: eventos.length,
    periodo_dias: dias,
    desde: desde,
    csv: csv,
  })
})
