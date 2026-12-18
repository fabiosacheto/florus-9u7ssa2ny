// pocketbase/migrations/0070_neutraliza_contas_teste.js
// SEGURANÇA (18/12/2026, decisão do consultor Ramon) — as três contas criadas pela migration
// 0010 usavam senha conhecida e uma delas era administradora. O banco é o mesmo da produção.
// Aqui, se existirem:
//   - a senha vira uma sequência aleatória que ninguém conhece (troca também derruba sessões);
//   - a conta admin de teste perde o papel de administrador.
// NADA é apagado: os registros e o histórico ligados a essas contas continuam onde estão.
migrate(
  (app) => {
    const emails = [
      'vendedor@teste.florus.com.br',
      'gestor@teste.florus.com.br',
      'admin@teste.florus.com.br',
    ]
    for (const email of emails) {
      let u = null
      try {
        u = app.findAuthRecordByEmail('users', email)
      } catch (_) {
        u = null
      }
      if (!u) continue
      u.setPassword($security.randomString(48))
      if (u.getString('role') === 'admin') u.set('role', '')
      app.save(u)
    }
  },
  (app) => {
    // sem reversão: a senha antiga era pública e não deve voltar
  },
)
