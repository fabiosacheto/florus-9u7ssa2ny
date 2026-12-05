// 0060_handoff_arquivado.js
// T-F4-005 — LIMPEZA DOS ENCAMINHAMENTOS DE TESTE (pedido do champion, 05/12/2026).
//
// PALAVRAS DELE: "Limpa os encaminhamentos de teste que você criou no pedido da Maria."
//
// A REGRA QUE SE APLICA AQUI: arquivar, nunca apagar. O encaminhamento tem documento entregue
// (`handoff_documentos`) e evento na Trilha; apagar quebraria a rastreabilidade, e a retenção do
// sistema impede. Arquivado sai da tela e pode voltar (a rota `/handoff/arquivar` desfaz).

migrate(
  (app) => {
    try {
      const c = app.findCollectionByNameOrId('handoffs')
      if (!c.fields.getByName('arquivado')) {
        c.fields.add(new BoolField({ name: 'arquivado', required: false }))
      }
      if (!c.fields.getByName('motivo_arquivamento')) {
        c.fields.add(new TextField({ name: 'motivo_arquivamento', required: false, max: 500 }))
      }
      app.save(c)
    } catch (err) {
      console.error('0060 handoffs: ' + String(err))
    }

    try {
      const d = app.findCollectionByNameOrId('handoff_documentos')
      if (!d.fields.getByName('arquivado')) {
        d.fields.add(new BoolField({ name: 'arquivado', required: false }))
        app.save(d)
      }
    } catch (err) {
      console.error('0060 handoff_documentos: ' + String(err))
    }

    console.log('0060: handoffs e handoff_documentos com arquivado')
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
    try {
      const d = app.findCollectionByNameOrId('handoff_documentos')
      try {
        d.fields.removeByName('arquivado')
      } catch (_) {}
      app.save(d)
    } catch (_) {}
  },
)
