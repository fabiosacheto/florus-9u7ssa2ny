// pocketbase/hooks/fila_pendencias.js
// T-F2-008 (SPEC-2-004) — fila de pendências da calculadora (CA-2-023, RN-2.021).
// Rota server-side GET /fila-pendencias: agrega as pendências nomeadas das 3 superfícies
// com DONO e MOTIVO por item — sem SLA inventado (RN-2.021: SLA é do champion quando houver).
// Acesso: gestor/admin (alçada de leitura de governança; vendedor recebe 403).
// Pedidos de prova (LIMPEZA-PROVA / intencao=teste / CP-F2-*) ficam FORA da fila — sem mutar
// dados: o filtro é só de leitura.
// ATENÇÃO JSVM: lógica toda INLINE no handler (lição T-F1-007).

routerAdd('GET', '/fila-pendencias', (e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  if (papel !== 'gestor' && papel !== 'admin') {
    return e.json(403, {
      error: 'Fila de pendências é leitura de governança — só gestor/admin (RLS).',
    })
  }

  const itens = []

  // 1) investimento em revisao_de_preco (I6) — dono = responsavel_nome; motivo = política ausente/vencida
  try {
    const invs = $app.findRecordsByFilter(
      'investimento',
      "estado = 'revisao_de_preco'",
      '-created',
      200,
      0,
    )
    for (const inv of invs) {
      const pedidoRef = inv.getString('pedido_id') || ''
      // fora da fila: pedidos de prova (LIMPEZA-PROVA / intencao=teste / CP-F2-*)
      let prova = false
      try {
        const ped = $app.findRecordsByFilter('pedidos', "pedido_id = '" + pedidoRef + "'", '', 1, 0)
        if (ped.length > 0) {
          const tags = ped[0].getString('tags') || ''
          const intencao = ped[0].getString('intencao') || ''
          if (
            tags.indexOf('limpeza-prova') >= 0 ||
            intencao === 'teste' ||
            pedidoRef.indexOf('CP-F2-') === 0
          )
            prova = true
        } else if (pedidoRef.indexOf('CP-F2-') === 0) {
          prova = true
        }
      } catch (_) {
        if (pedidoRef.indexOf('CP-F2-') === 0) prova = true
      }
      if (prova) continue
      itens.push({
        superficie: 'investimento',
        objeto: pedidoRef,
        pendencia: 'revisao_de_preco — política de investimento ausente ou componente vencido (I6)',
        dono: inv.getString('responsavel_nome') || 'Fábio (admin)',
        motivo: 'comparação com política não publicada — revisão de preço antes de liberar',
        created: inv.getString('created'),
      })
    }
  } catch (err) {
    console.error('fila: falha ao ler investimento', err)
  }

  // 2) composição nao_calculavel — dono = responsavel_nome; motivo = pendência nomeada da linha
  try {
    const comps = $app.findRecordsByFilter(
      'composicao',
      "estado = 'nao_calculavel'",
      '-created',
      200,
      0,
    )
    for (const comp of comps) {
      const pedidoRef = comp.getString('pedido_id') || ''
      let prova = false
      try {
        const ped = $app.findRecordsByFilter('pedidos', "pedido_id = '" + pedidoRef + "'", '', 1, 0)
        if (ped.length > 0) {
          const tags = ped[0].getString('tags') || ''
          const intencao = ped[0].getString('intencao') || ''
          if (
            tags.indexOf('limpeza-prova') >= 0 ||
            intencao === 'teste' ||
            pedidoRef.indexOf('CP-F2-') === 0
          )
            prova = true
        } else if (pedidoRef.indexOf('CP-F2-') === 0) {
          prova = true
        }
      } catch (_) {
        if (pedidoRef.indexOf('CP-F2-') === 0) prova = true
      }
      if (prova) continue
      itens.push({
        superficie: 'composicao',
        objeto: pedidoRef + ' / linha ' + (comp.getString('produto_id') || '?'),
        pendencia: 'nao_calculavel',
        dono: comp.getString('responsavel_nome') || 'Fábio (admin)',
        motivo: comp.getString('pendencias') || 'linha sem cálculo — pendência nomeada no registro',
        created: comp.getString('created'),
      })
    }
  } catch (err) {
    console.error('fila: falha ao ler composicao', err)
  }

  // 3) produtos pendente_aprovacao — dono = responsavel; motivo = pendências nomeadas
  try {
    const prods = $app.findRecordsByFilter(
      'produtos',
      "status = 'pendente_aprovacao'",
      '-created',
      200,
      0,
    )
    for (const prod of prods) {
      itens.push({
        superficie: 'catalogo',
        objeto: prod.getString('produto_id') + ' — ' + prod.getString('nome'),
        pendencia: 'pendente_aprovacao',
        dono: prod.getString('responsavel') || 'Fábio (admin)',
        motivo: prod.getString('pendencias') || 'item incompleto — pendência nomeada no registro',
        created: prod.getString('created'),
      })
    }
  } catch (err) {
    console.error('fila: falha ao ler produtos', err)
  }

  return e.json(200, { total: itens.length, itens: itens })
})
