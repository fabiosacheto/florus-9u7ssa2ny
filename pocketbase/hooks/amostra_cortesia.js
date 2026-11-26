// pocketbase/hooks/amostra_cortesia.js
// T-F4-003 (SPEC-4-002) — OS TRÊS FATOS QUE DECIDEM A COBRANÇA, marcados no pedido.
//
// DECISÃO DO CHAMPION (26/11/2026), confirmada por ele nesta task:
//   • O VENDEDOR marca no próprio pedido se a pessoa já é cliente e se visitou a fábrica.
//   • A VISITA PODE SER MARCADA DEPOIS: a cobrança nasce cobrada e vira cortesia, com histórico.
//   • Só o FÁBIO aprova cortesia estratégica e mudança de valor (as ações ficam no hook
//     `amostra_aprovacoes.js`, porque aprovação não é ato do vendedor).
//
// POR QUE ESTE HOOK EXISTE: `eh_cliente` e `visitou_fabrica` são fatos com consequência de
// dinheiro — quem marca fica na Trilha, com de→para. O vendedor só marca no que é dele.
//
// LIÇÃO JSVM (erro que o QA pegou em 26/11): os callbacks rodam em outro pool de VM. Função
// declarada no topo do arquivo NÃO existe em runtime — `ReferenceError`. Tudo tem de ficar
// INLINE dentro do callback. O QA antigo não pegava isso; o de agora pega (integrations).
//
// UM HOOK POR ARQUIVO.

onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()

  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const r = e.record
  const original = r.original()
  const atorNome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const atorId = auth ? auth.id : ''
  const pedidoRef = r.getString('pedido_id') || ''

  const mudouCliente = r.getBool('eh_cliente') !== original.getBool('eh_cliente')
  const mudouVisita = r.getBool('visitou_fabrica') !== original.getBool('visitou_fabrica')
  const mudouEstrategico = r.getBool('lead_estrategico') !== original.getBool('lead_estrategico')

  // nada de amostra mudou: segue o fluxo normal do pedido, sem tocar em nada
  if (!mudouCliente && !mudouVisita && !mudouEstrategico) return e.next()

  // ---------- quem pode marcar ----------
  const dono = original.getString('vendedor_id')
  if (papel === 'vendedor' && dono && dono !== atorId) {
    throw new ForbiddenError('Você só pode marcar os dados de amostra dos seus próprios pedidos.')
  }

  r.set('amostra_fatos_por', atorNome)
  r.set('amostra_fatos_em', new Date().toISOString())

  const res = e.next()

  // ---------- o registro na Trilha, INLINE (sem função no topo — lição JSVM) ----------
  function registrar(campo, antes, depois, motivo) {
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
      ev.set('acao', 'marcar_fatos_amostra')
      ev.set('campo', campo)
      ev.set('antes', antes)
      ev.set('depois', depois)
      ev.set('motivo', motivo)
      ev.set('versao', 0)
      ev.set('resultado', 'permitido')
      ev.set('pedido_id_ref', pedidoRef)
      $app.save(ev)
    } catch (err) {
      console.error('amostra_cortesia: falha ao registrar evento', err)
    }
  }

  if (mudouCliente) {
    registrar(
      'eh_cliente',
      original.getBool('eh_cliente') ? 'sim' : 'não',
      r.getBool('eh_cliente') ? 'sim' : 'não',
      'Cliente da Florus não paga amostra',
    )
  }
  if (mudouVisita) {
    registrar(
      'visitou_fabrica',
      original.getBool('visitou_fabrica') ? 'sim' : 'não',
      r.getBool('visitou_fabrica') ? 'sim' : 'não',
      'Não-cliente que visitou a fábrica recebe amostra em cortesia',
    )
  }
  if (mudouEstrategico) {
    registrar(
      'lead_estrategico',
      original.getBool('lead_estrategico') ? 'sim' : 'não',
      r.getBool('lead_estrategico') ? 'sim' : 'não',
      'Marcação de lead estratégico (não isenta sozinho: exige autorização do gestor)',
    )
  }

  return res
}, 'pedidos')
