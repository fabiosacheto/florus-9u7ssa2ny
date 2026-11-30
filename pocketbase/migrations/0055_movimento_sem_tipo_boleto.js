// 0055_movimento_sem_tipo_boleto.js
// T-F4-004 — sobra da simplificação de 30/11/2026.
//
// A migration 0054 tirou os campos do ciclo do boleto, mas a lista de `tipo` em
// `movimentos_cobranca` ainda aceitava `boleto` — sobra do fluxo que deixou de existir. Um tipo de
// movimento que não existe mais é um caminho que alguém pode escolher e o sistema não sabe tratar.
//
// Fica o que aconteceu de verdade: pagamento · pendencia · resolucao · credito · reembolso.
// O único registro com `tipo='boleto'` é de ensaio (PROVA BOLETO 1038) e NÃO é reescrito — a
// retenção preserva o histórico; o valor antigo continua legível no banco.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('movimentos_cobranca')
    const campo = col.fields.getByName('tipo')
    if (campo && Array.isArray(campo.values)) {
      campo.values = campo.values.filter((v) => v !== 'boleto')
    }
    app.save(col)
    console.log('0055: tipo "boleto" removido da lista de movimentos')
  },
  (app) => {
    const col = app.findCollectionByNameOrId('movimentos_cobranca')
    const campo = col.fields.getByName('tipo')
    if (campo && Array.isArray(campo.values) && campo.values.indexOf('boleto') < 0) {
      campo.values.push('boleto')
    }
    app.save(col)
  },
)
