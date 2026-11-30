// 0054_boleto_simples.js
// T-F4-004 — SIMPLIFICAÇÃO PEDIDA PELO CHAMPION (30/11/2026):
//
//   "Não precisa fazer todo esse controle com o boleto. Basta apenas deixar um campo que o
//    pagamento foi feito por boleto. Preciso da sua inteligência para criar um sistema funcional,
//    com controle, mas simples e fácil de usar."
//
// O QUE SAI: o ciclo de vida do boleto (emissão, vencimento, linha digitável, envio ao cliente).
// Era controle meu sobre um documento que nasce no site do Banco — trabalho sem retorno para
// quem vende.
//
// O QUE FICA: o campo `forma_pagamento` com PIX · boleto · cartão de crédito. É o controle que
// importa: saber por onde o dinheiro entrou. E fica a alçada: boleto quem registra é o gestor,
// porque é ele quem vê o extrato bancário (regra dele, de 30/11).
//
// `envio_liberado` fica: é a regra de que o pagamento confirmado libera o envio da amostra.
// Uma linha na tela, nenhum passo extra.

migrate(
  (app) => {
    const cob = app.findCollectionByNameOrId('cobrancas')
    for (const campo of [
      'boleto_emitido_em',
      'boleto_vencimento',
      'boleto_linha',
      'boleto_emitido_por',
      'boleto_enviado_em',
    ]) {
      try {
        cob.fields.removeByName(campo)
      } catch (_) {}
    }
    app.save(cob)
    console.log('0054: campos de ciclo do boleto removidos — fica só a forma de pagamento')
  },
  (app) => {
    const cob = app.findCollectionByNameOrId('cobrancas')
    if (!cob.fields.getByName('boleto_emitido_em')) {
      cob.fields.add(new DateField({ name: 'boleto_emitido_em' }))
    }
    if (!cob.fields.getByName('boleto_vencimento')) {
      cob.fields.add(new DateField({ name: 'boleto_vencimento' }))
    }
    if (!cob.fields.getByName('boleto_linha')) {
      cob.fields.add(new TextField({ name: 'boleto_linha', max: 200 }))
    }
    if (!cob.fields.getByName('boleto_emitido_por')) {
      cob.fields.add(new TextField({ name: 'boleto_emitido_por' }))
    }
    if (!cob.fields.getByName('boleto_enviado_em')) {
      cob.fields.add(new DateField({ name: 'boleto_enviado_em' }))
    }
    app.save(cob)
  },
)
