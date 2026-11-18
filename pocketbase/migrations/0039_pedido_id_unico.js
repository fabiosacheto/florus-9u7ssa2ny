// 0039_pedido_id_unico.js
// Correção de integridade (varredura de 18/11/2026, pedido do champion Fábio).
//
// MOTIVO: o número do pedido (AAAAMMDD-####) é calculado no NAVEGADOR — lê o maior
// número do dia e soma 1. Dois envios simultâneos (duas abas, dois vendedores) leem o
// mesmo maior número e gravam o MESMO valor; como a coleção não tinha nenhuma trava de
// unicidade, o banco aceitava os dois. Hoje há 9 números repetidos em 58 registros.
//
// SOLUÇÃO: índice UNIQUE PARCIAL — só vale para pedidos ATIVOS (arquivado falso/nulo).
// Registros antigos, históricos e substituídos continuam exatamente com o número que
// tinham: nada é renomeado, nada é apagado (retenção). O que a trava impede é a
// ocorrência NOVA: dois pedidos ativos com o mesmo número.
//
// O app também passou a gerar o número de forma que não colida (ver src/lib/numeroPedido.ts
// e FormularioPedido): se o create falhar por número repetido, ele tenta de novo com o
// próximo livre, em vez de gravar duplicado.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    // (name, unique, columnsExpr, where)
    col.addIndex(
      'idx_pedidos_pedido_id_ativo',
      true,
      'pedido_id',
      'arquivado = false OR arquivado IS NULL',
    )
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.removeIndex('idx_pedidos_pedido_id_ativo')
    } catch (_) {}
    app.save(col)
  },
)
