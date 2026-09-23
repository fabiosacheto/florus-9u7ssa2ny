// pocketbase/migrations/0012_fix_auditoria_rules.js
// Correção (debug T-F1-007, 2026-09-23): a migration 0010 criou a coleção `auditoria`
// com bloco declarativo new Collection({...}) — o MESMO formato que já havia falhado
// na 0011. Os campos foram recriados na 0011, mas as REGRAS não: a coleção live ficou
// com listRule/viewRule nulos (só superusuário lê). A tela Usuários e Acessos recebia
// erro de leitura, engolia no catch e mostrava "Nenhum evento registrado ainda".
// Esta migration aplica as regras na coleção EXISTENTE (findCollectionByNameOrId +
// app.save — formato que persiste, como comprovado em users e pedidos).
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('auditoria')
    col.listRule = "@request.auth.role = 'gestor' || @request.auth.role = 'admin'"
    col.viewRule = "@request.auth.role = 'gestor' || @request.auth.role = 'admin'"
    col.createRule = null // escrita somente por hooks do servidor
    col.updateRule = null
    col.deleteRule = null // retenção para sempre
    app.save(col)
  },
  (app) => {
    // Down: volta ao estado anterior (regras nulas)
    const col = app.findCollectionByNameOrId('auditoria')
    col.listRule = null
    col.viewRule = null
    app.save(col)
  },
)
