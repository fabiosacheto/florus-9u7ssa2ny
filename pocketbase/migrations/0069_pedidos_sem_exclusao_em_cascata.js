// pocketbase/migrations/0069_pedidos_sem_exclusao_em_cascata.js
// SEGURANÇA (18/12/2026) — apagar um usuário NÃO pode apagar os pedidos dele.
// `pedidos.vendedor_id` nasceu com cascadeDelete = true (migration 0001). Com isso, remover um
// vendedor pelo painel apagaria todos os pedidos dele, contrariando a retenção permanente
// decidida pelo champion. Aqui a relação passa a cascadeDelete = false. Nenhum dado muda.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    const campo = col.fields.getByName('vendedor_id')
    if (campo && campo.cascadeDelete) {
      campo.cascadeDelete = false
      app.save(col)
    }
  },
  (app) => {
    // reversão intencionalmente vazia: voltar a apagar pedidos em cascata não é desejado
  },
)
