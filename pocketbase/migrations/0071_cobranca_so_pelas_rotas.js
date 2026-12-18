// pocketbase/migrations/0071_cobranca_so_pelas_rotas.js
// SEGURANÇA (18/12/2026) — dinheiro da amostra só muda pelas rotas do servidor.
// Antes, o vendedor dono podia mudar pela API valor, estado, isenção, autorizado_por,
// envio_liberado e valor_pago de `cobrancas`, pulando a aprovação do Fábio. Nenhuma tela grava
// direto nessa coleção: tudo passa por /cobranca/* e /amostra/*, que usam $app.save e não
// dependem destas regras. O aceite da amostra continua sendo criado pela tela, mas não é mais
// editável pela API (nenhuma tela o edita).
migrate(
  (app) => {
    const cob = app.findCollectionByNameOrId('cobrancas')
    cob.createRule = null
    cob.updateRule = null
    app.save(cob)

    const ace = app.findCollectionByNameOrId('amostras_aceite')
    ace.updateRule = null
    app.save(ace)
  },
  (app) => {
    const cob = app.findCollectionByNameOrId('cobrancas')
    cob.createRule =
      "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'"
    cob.updateRule =
      "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (@request.auth.role = 'vendedor' && vendedor_id = @request.auth.id)"
    app.save(cob)
  },
)
