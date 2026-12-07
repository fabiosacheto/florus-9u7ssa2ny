// Teste temporário de rota — será removido assim que eu descobrir por que a rota grande não sobe.
routerAdd('GET', '/teste-rota-tf5002', (e) => {
  return e.json(200, { ok: true, hora: new Date().toISOString() })
})
