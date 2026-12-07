// Teste temporário — removido junto com o diagnóstico da rota.
routerAdd('GET', '/teste-rota-tf5002', (e) => {
  return e.json(200, { ok: true, hora: new Date().toISOString() })
})
