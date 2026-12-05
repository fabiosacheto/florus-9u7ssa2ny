// 0060_handoff_arquivado.js
// T-F4-005 — LIMPEZA DOS ENCAMINHAMENTOS DE TESTE (pedido do champion, 05/12/2026).
//
// PALAVRAS DELE: "Limpa os encaminhamentos de teste que você criou no pedido da Maria."
// E, antes: "tire os pedidos que não são usados... Eles só poluem a lista e dificultam achar
// o pedido ativo."
//
// A REGRA QUE SE APLICA AQUI: arquivar, nunca apagar. O encaminhamento tem documento entregue
// (`handoff_documentos`) e evento na Trilha; apagar quebraria a rastreabilidade e a retenção do
// sistema impede. Arquivado sai da tela e pode voltar.
//
// Este campo também serve para o futuro: encaminhamento encerrado por engano fica visível como
// histórico, e o gestor decide o que a área vê.

migrate(
  (app) => {
    const c = app.findCollectionByNameOrId('handoffs')
    if (!c.fields.getByName('arquivado')) {
      c.fields.add(new BoolField({ name: 'arquivado', required: false }))
    }
    if (!c.fields.getByName('motivo_arquivamento')) {
      c.fields.add(new TextField({ name: 'motivo_arquivamento', required: false, max: 500 }))
    }
    app.save(c)
    console.log('0060: handoffs.arquivado + motivo_arquivamento')
  },
  (app) => {
    try {
      const c = app.findCollectionByNameOrId('handoffs')
      try {
        c.fields.removeByName('arquivado')
      } catch (_) {}
      try {
        c.fields.removeByName('motivo_arquivamento')
      } catch (_) {}
      app.save(c)
    } catch (_) {}
  },
)
