// 0064_handoff_indice_arquivado.js
// T-F4-006 — ENCAMINHAMENTO ARQUIVADO NÃO OCUPA A VAGA DA ÁREA.
//
// DEFEITO ENCONTRADO AO PREPARAR A PROVA EM TELA (05/12/2026): o índice único
// `idx_handoff_ativo_por_area` garantia um encaminhamento ativo por pedido + área. Ele excluía
// `recusado` e `expirado` — mas não `arquivado`. Resultado: um encaminhamento de ENSAIO arquivado
// (HND-2026-0011) bloqueava o envio de um encaminhamento novo para a mesma área no mesmo pedido,
// com a mensagem "esta área já tem um encaminhamento em andamento".
//
// Arquivado é registro que saiu da tela e do trabalho (a limpeza manda ARQUIVAR, nunca apagar).
// Ele não pode segurar a vaga de quem está trabalhando de verdade.
//
// O QUE MUDA: o índice passa a ignorar `recusado`, `expirado` e o que está arquivado.
// Nada é apagado; só a regra de unicidade fica correta.

migrate(
  (app) => {
    const handoffs = app.findCollectionByNameOrId('handoffs')
    const restantes = []
    for (const sql of handoffs.indexes) {
      if (sql.indexOf('idx_handoff_ativo_por_area') >= 0) continue
      restantes.push(sql)
    }
    restantes.push(
      "CREATE UNIQUE INDEX idx_handoff_ativo_por_area ON handoffs (pedido_id, area) WHERE estado NOT IN ('recusado', 'expirado') AND COALESCE(arquivado, 0) = 0",
    )
    handoffs.indexes = restantes
    app.save(handoffs)
    console.log('0064: índice do encaminhamento ativo ignora arquivado')
  },
  (app) => {
    const handoffs = app.findCollectionByNameOrId('handoffs')
    const restantes = []
    for (const sql of handoffs.indexes) {
      if (sql.indexOf('idx_handoff_ativo_por_area') >= 0) continue
      restantes.push(sql)
    }
    restantes.push(
      "CREATE UNIQUE INDEX idx_handoff_ativo_por_area ON handoffs (pedido_id, area) WHERE estado NOT IN ('recusado', 'expirado')",
    )
    handoffs.indexes = restantes
    app.save(handoffs)
  },
)
