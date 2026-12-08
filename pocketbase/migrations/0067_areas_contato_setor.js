// 0067_areas_contato_setor.js
// T-F5-03 (SPEC-5-001) — A PENDÊNCIA DE DINHEIRO PRECISA TER DESTINO.
//
// O QUE O CHAMPION DECIDIU EM 08/12/2026: não há um nome de pessoa responsável pelo Financeiro.
// "Acho melhor você atribuir um cargo e um email. Assim, caso mude o responsável pelo Financeiro,
// o sistema não para."
//
// POR QUE ISSO É UM CAMPO E NÃO UM TEXTO NO HOOK: hoje o hook da prontidão grava `dono_pendencia`
// como a palavra "Financeiro" — texto solto, que não leva a ninguém e que se perde quando a pessoa
// muda de função. Com cargo e e-mail no cadastro da área, a pendência aponta para um destino fixo e
// a troca de responsável não exige mexer no código.
//
// O QUE ESTA MIGRATION FAZ:
//   1. acrescenta `responsavel_cargo` e `responsavel_email` em `areas_handoff`;
//   2. preenche o Financeiro com o que o champion confirmou em 08/12 (cargo "Financeiro" e
//      financeiro@florus.com.br) — só nesse registro, e só se ainda estiver vazio.
// NÃO apaga nem reescreve `responsavel_padrao`, que continua existindo para quando a Florus quiser
// nomear uma pessoa. As outras 9 áreas ficam vazias: quem preenche é o champion.

migrate(
  (app) => {
    const areas = app.findCollectionByNameOrId('areas_handoff')

    if (!areas.fields.getByName('responsavel_cargo')) {
      areas.fields.add(new TextField({ name: 'responsavel_cargo', required: false, max: 80 }))
    }
    if (!areas.fields.getByName('responsavel_email')) {
      areas.fields.add(new TextField({ name: 'responsavel_email', required: false, max: 160 }))
    }
    app.save(areas)

    // preenche o Financeiro com a decisão do champion (08/12/2026), sem sobrescrever nada
    try {
      const fin = app.findFirstRecordByData('areas_handoff', 'codigo', 'financeiro')
      let mudou = false
      if (!fin.getString('responsavel_cargo')) {
        fin.set('responsavel_cargo', 'Financeiro')
        mudou = true
      }
      if (!fin.getString('responsavel_email')) {
        fin.set('responsavel_email', 'financeiro@florus.com.br')
        mudou = true
      }
      if (mudou) {
        app.save(fin)
        console.log('0067: Financeiro com cargo e e-mail do setor')
      }
    } catch (err) {
      console.error('0067: não consegui preencher o Financeiro: ' + String(err))
    }

    console.log('0067: areas_handoff ganhou responsavel_cargo e responsavel_email')
  },
  (app) => {
    try {
      const areas = app.findCollectionByNameOrId('areas_handoff')
      if (areas.fields.getByName('responsavel_cargo'))
        areas.fields.removeByName('responsavel_cargo')
      if (areas.fields.getByName('responsavel_email')) {
        areas.fields.removeByName('responsavel_email')
      }
      app.save(areas)
    } catch (_) {}
  },
)
