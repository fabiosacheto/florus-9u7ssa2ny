// 0053_pagamento_formas_boleto.js
// T-F4-004 — CONSIDERAÇÃO DO CHAMPION (30/11/2026), que corrige a regra de dinheiro:
//
//   "O pagamento da amostra pode ser feito por Boleto (a Florus tem que gerar esse boleto, o
//    vendedor envia para o cliente, o Gestor encontra o pagamento no extrato bancário e o Gestor
//    registra o pagamento na conta do cliente, liberando o envio da Amostra), por cartão de
//    crédito ou por PIX. NUNCA é pagamento por dinheiro."
//
// O QUE MUDA:
//   1. FORMAS = boleto · cartão de crédito · PIX. `dinheiro` SAI (não é forma de pagamento da
//      Florus); `transferencia` e `outro` também saem: o dinheiro entra por um desses três.
//   2. BOLETO TEM CAMINHO PRÓPRIO: a Florus EMITE, o vendedor ENVIA ao cliente, o GESTOR confere
//      o extrato bancário e REGISTRA o pagamento. O vendedor não confirma boleto.
//   3. PAGAMENTO CONFIRMADO LIBERA O ENVIO DA AMOSTRA — é o que destrava a logística.

migrate(
  (app) => {
    const FORMAS = ['pix', 'boleto', 'cartao_credito']

    // ---------- 1. as formas na cobrança ----------
    const cob = app.findCollectionByNameOrId('cobrancas')
    const fc = cob.fields.getByName('forma_pagamento')
    if (fc) {
      fc.values = FORMAS
    }

    // ---------- 2. o caminho do boleto e a liberação do envio ----------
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
    // O pagamento confirmado libera o envio da amostra (regra dita em 30/11).
    if (!cob.fields.getByName('envio_liberado')) {
      cob.fields.add(new BoolField({ name: 'envio_liberado' }))
    }
    if (!cob.fields.getByName('envio_liberado_em')) {
      cob.fields.add(new DateField({ name: 'envio_liberado_em' }))
    }
    app.save(cob)

    // ---------- 3. as formas no movimento e o ato de emitir o boleto ----------
    const mov = app.findCollectionByNameOrId('movimentos_cobranca')
    const ff = mov.fields.getByName('forma')
    if (ff) {
      ff.values = FORMAS
    }
    const ft = mov.fields.getByName('tipo')
    if (ft) {
      const vals = ft.values || []
      if (vals.indexOf('boleto') < 0) {
        ft.values = vals.concat(['boleto'])
      }
    }
    app.save(mov)

    console.log('0053: formas de pagamento = pix, boleto, cartao_credito (dinheiro removido)')
  },
  (app) => {
    try {
      const cob = app.findCollectionByNameOrId('cobrancas')
      const fc = cob.fields.getByName('forma_pagamento')
      if (fc) fc.values = ['pix', 'boleto', 'transferencia', 'dinheiro', 'outro']
      for (const c of [
        'boleto_emitido_em',
        'boleto_vencimento',
        'boleto_linha',
        'boleto_emitido_por',
        'boleto_enviado_em',
        'envio_liberado',
        'envio_liberado_em',
      ]) {
        try {
          cob.fields.removeByName(c)
        } catch (_) {}
      }
      app.save(cob)
    } catch (_) {}
    try {
      const mov = app.findCollectionByNameOrId('movimentos_cobranca')
      const ff = mov.fields.getByName('forma')
      if (ff) ff.values = ['pix', 'boleto', 'transferencia', 'dinheiro', 'outro']
      const ft = mov.fields.getByName('tipo')
      if (ft) {
        ft.values = (ft.values || []).filter(function (v) {
          return v !== 'boleto'
        })
      }
      app.save(mov)
    } catch (_) {}
  },
)
