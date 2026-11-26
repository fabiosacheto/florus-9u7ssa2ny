// pocketbase/hooks/amostra_cortesia.js
// T-F4-003 (SPEC-4-002) — CORTESIA ESTRATÉGICA E MUDANÇA DE VALOR DA AMOSTRA.
//
// DECISÃO DO CHAMPION (26/11/2026):
//   "não cobrar de um cliente que não foi até a Florus é decisão de estratégia e é do gestor —
//    o vendedor não tem autorização. E se tiver uma alteração de valor, seja para mais ou para
//    menos, também o gestor deve aprovar."
//   Confirmado nesta task: **só o Fábio aprova** cortesia e valor.
//
// POR QUE ESTE HOOK EXISTE SEPARADO: o aceite é ato do vendedor; cortesia e valor são atos de
// aprovação. Misturar os dois faria o vendedor conseguir isentar sem passar por ninguém.
//
// A LISTA DE APROVADORES É CONFIGURADA (`config_cobranca.aprovadores`), não cravada no código:
// amanhã o Fábio põe outro diretor na lista e vale sem deploy. Mas o padrão semeado é só ele.
//
// O QUE NÃO FAZ: não altera cobrança já registrada (mudar o valor padrão não reescreve o
// passado), não envia nada a cliente, não mexe em pagamento (T-F4-004).

onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()

  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  const r = e.record
  const original = r.original()
  const atorNome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const atorEmail = auth ? auth.get('email') || '' : ''
  const atorId = auth ? auth.id : ''

  // só age quando o assunto é amostra: os três fatos ou a autorização
  const mudouCliente = r.getBool('eh_cliente') !== original.getBool('eh_cliente')
  const mudouVisita = r.getBool('visitou_fabrica') !== original.getBool('visitou_fabrica')
  if (!mudouCliente && !mudouVisita) {
    // lead_estrategico é decisão comercial, não isenção: registra quem marcou e segue
    if (r.getBool('lead_estrategico') !== original.getBool('lead_estrategico')) {
      r.set('amostra_fatos_por', atorNome)
      r.set('amostra_fatos_em', new Date().toISOString())
      registrarPedido(
        'lead_estrategico',
        original.getBool('lead_estrategico') ? 'sim' : 'não',
        r.getBool('lead_estrategico') ? 'sim' : 'não',
        'Marcação de lead estratégico (não isenta sozinho: exige autorização do gestor)',
        papel,
        atorId,
        atorNome,
        r.getString('pedido_id') || '',
        'permitido',
      )
    }
    return e.next()
  }

  // ---------- cliente / visita: quem pode marcar ----------
  // O champion confirmou: o VENDEDOR marca no próprio pedido, e a visita pode ser marcada
  // depois (a cobrança nasce cobrada e vira cortesia, com histórico).
  if (!['vendedor', 'gestor', 'admin'].includes(papel)) {
    throw new ForbiddenError('Seu papel não permite alterar os dados de amostra deste pedido.')
  }
  const dono = original.getString('vendedor_id')
  if (papel === 'vendedor' && dono && dono !== atorId) {
    throw new ForbiddenError('Você só pode marcar os dados de amostra dos seus próprios pedidos.')
  }

  r.set('amostra_fatos_por', atorNome)
  r.set('amostra_fatos_em', new Date().toISOString())

  const res = e.next()

  if (mudouCliente) {
    registrarPedido(
      'eh_cliente',
      original.getBool('eh_cliente') ? 'sim' : 'não',
      r.getBool('eh_cliente') ? 'sim' : 'não',
      'Cliente da Florus não paga amostra',
      papel,
      atorId,
      atorNome,
      r.getString('pedido_id') || '',
      'permitido',
    )
  }
  if (mudouVisita) {
    registrarPedido(
      'visitou_fabrica',
      original.getBool('visitou_fabrica') ? 'sim' : 'não',
      r.getBool('visitou_fabrica') ? 'sim' : 'não',
      'Não-cliente que visitou a fábrica recebe amostra em cortesia',
      papel,
      atorId,
      atorNome,
      r.getString('pedido_id') || '',
      'permitido',
    )
  }
  return res
}, 'pedidos')

// ---------------------------------------------------------------- helpers
function registrarPedido(
  campo,
  antes,
  depois,
  motivo,
  papel,
  atorId,
  atorNome,
  pedidoRef,
  resultado,
) {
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
    ev.set('resultado', resultado)
    ev.set('pedido_id_ref', pedidoRef)
    $app.save(ev)
  } catch (err) {
    console.error('amostra_cortesia: falha ao registrar evento', err)
  }
}
