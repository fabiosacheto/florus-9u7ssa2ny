// pocketbase/migrations/0013_fix_fabio_verified.js
// A pedido do champion (2026-09-24): marca a conta fabio@florus.com.br como
// verificada (verified=true), alinhando-a às demais contas (badge "Ativo" na
// tela Usuários e Acessos). A conta foi criada manualmente em 20/08, antes da
// tela existir, e ficou com verified=false — cosmético, sem impacto de acesso.
migrate(
  (app) => {
    let fabio = null
    try {
      fabio = app.findFirstRecordByFilter('users', "email = 'fabio@florus.com.br'")
    } catch (_) {
      fabio = null
    }
    if (fabio && !fabio.get('verified')) {
      fabio.setVerified(true)
      app.save(fabio)
    }
  },
  (app) => {
    let fabio = null
    try {
      fabio = app.findFirstRecordByFilter('users', "email = 'fabio@florus.com.br'")
    } catch (_) {
      fabio = null
    }
    if (fabio) {
      fabio.setVerified(false)
      app.save(fabio)
    }
  },
)
