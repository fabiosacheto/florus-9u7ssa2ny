// 0038_arquivamento_pedidos.js
// Correção de integridade (varredura de 18/11/2026, pedido do champion Fábio).
//
// MOTIVO: 20 pedidos criados por testes/ensaios (TDD, provas de fase, "limpeza-prova")
// aparecem hoje no Pipe e na Lista de Pedidos como se fossem pedidos reais de cliente.
// A retenção é permanente (deleteRule null): nada é apagado. Em vez disso eles passam a
// ser ARQUIVADOS — campo `arquivado` marcado, telas filtram, histórico preservado.
//
// MIGRATION × DADOS: o guia da plataforma diz que corrigir registros específicos não é
// migration. Por isso aqui só se cria a ESTRUTURA (campo + índice). A marcação dos 20
// registros é feita depois, pela API de registros, por id — uma correção pontual.
//
// O que este arquivo faz:
//   1. pedidos.arquivado (bool)  — true = fora das telas operacionais, histórico intacto
//   2. pedidos.motivo_arquivamento (text) — por que saiu da operação (rastreável)
//   3. índice único em pedido_id, com WHERE para não travar linhagens não migradas —
//      aplicado depois da deduplicação (ver 0039, que só roda com a tabela já limpa)
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    if (!col.fields.getByName('arquivado')) {
      col.fields.add(new BoolField({ name: 'arquivado', required: false }))
    }
    if (!col.fields.getByName('motivo_arquivamento')) {
      col.fields.add(new TextField({ name: 'motivo_arquivamento', required: false }))
    }

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    try {
      col.fields.removeByName('arquivado')
    } catch (_) {}
    try {
      col.fields.removeByName('motivo_arquivamento')
    } catch (_) {}
    app.save(col)
  },
)
