/// <reference path="../pb_data/types.d.ts" />
// T-F3-004 (SPEC-3-002, onda 4; RN-3.006 e RN-3.008) — REVISÃO, VERSÃO E ROLLBACK da proposta.
//
// Por que esta migration existe: a coleção `propostas` já nasceu com `versao` e
// `substituido_por` (0035), mas não havia como uma proposta virar versão nova sem ser
// montada do zero — e nada dizia de QUAL proposta ela veio. Sem isso, duas pessoas editam
// o mesmo documento e ninguém sabe qual foi enviado ao cliente.
//
// O que entra:
//   1) `proposta_origem` — número da proposta que iniciou a linhagem (vazio = é a primeira);
//   2) `rollback_de`     — número da proposta cujo conteúdo foi restaurado (recibo do rollback);
//   3) estado `substituida` já existe no select; a versão antiga passa a apontar para a nova
//      por `substituido_por` (mesmo padrão do versionamento dos pedidos, Fase 1);
//   4) alçadas na MATRIZ (fail-closed, RN-2.019), com as decisões do champion de 02/11/2026:
//        - nova versão / editar proposta .... vendedor DONO da proposta, gestor, admin
//        - marcar como revisada ............. vendedor DONO da proposta, gestor, admin
//        - voltar para a versão anterior .... gestor e admin (padrão T-F2-008)
//      A matriz só muda por migration aprovada (escrita ninguém tem via API).
//
// Nada é apagado: a versão substituída continua no banco, com o histórico e a auditoria.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('propostas')

    if (!col.fields.getByName('proposta_origem')) {
      col.fields.add(new TextField({ name: 'proposta_origem', required: false }))
    }
    if (!col.fields.getByName('rollback_de')) {
      col.fields.add(new TextField({ name: 'rollback_de', required: false }))
    }
    app.save(col)

    // ---- matriz de alçadas: superfície `proposta`, e o papel `vendedor` passa a existir ----
    // Antes o select só aceitava gestor/admin; a decisão de 02/11 inclui o VENDEDOR DONO.
    // Quem é o dono é conferido no hook (o papel sozinho não basta).
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const campoPapel = matriz.fields.getByName('papel_minimo')
    if (campoPapel && campoPapel.values.indexOf('vendedor') < 0) {
      campoPapel.values = ['vendedor'].concat(campoPapel.values)
      app.save(matriz)
    }

    const sementes = [
      {
        superficie: 'proposta',
        acao: 'nova_versao_proposta',
        papel_minimo: 'vendedor',
        alcada_extra:
          'vendedor SÓ na própria proposta (dono); gestor/admin em todas; exige motivo >= 10',
        fonte: 'SPEC-3-002 RN-3.006; champion 02/11/2026 (T-F3-004)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'proposta',
        acao: 'revisar_proposta',
        papel_minimo: 'vendedor',
        alcada_extra: 'vendedor SÓ na própria proposta (dono); gestor/admin em todas',
        fonte: 'SPEC-3-002 RN-3.005; champion 02/11/2026 (T-F3-004)',
        responsavel: 'Fábio (admin)',
      },
      {
        superficie: 'proposta',
        acao: 'rollback_proposta',
        papel_minimo: 'gestor',
        alcada_extra:
          'restaura o conteúdo da última versão revisada com recibo (quem, quando, de qual para qual, por quê)',
        fonte: 'SPEC-3-002 RN-3.008; padrão T-F2-008; champion 02/11/2026',
        responsavel: 'Fábio (admin)',
      },
    ]
    const colMatriz = app.findCollectionByNameOrId('matriz_alcadas')
    for (const s of sementes) {
      const existentes = app.findRecordsByFilter(
        'matriz_alcadas',
        "superficie = '" + s.superficie + "' && acao = '" + s.acao + "'",
        '',
        1,
        0,
      )
      if (existentes.length > 0) continue
      const rec = new Record(colMatriz)
      rec.set('superficie', s.superficie)
      rec.set('acao', s.acao)
      rec.set('papel_minimo', s.papel_minimo)
      rec.set('alcada_extra', s.alcada_extra)
      rec.set('fonte', s.fonte)
      rec.set('responsavel', s.responsavel)
      app.save(rec)
    }
  },
  (app) => {
    const col = app.findCollectionByNameOrId('propostas')
    try {
      const a = col.fields.getByName('proposta_origem')
      if (a) col.fields.removeById(a.id)
    } catch (_) {}
    try {
      const b = col.fields.getByName('rollback_de')
      if (b) col.fields.removeById(b.id)
    } catch (_) {}
    app.save(col)

    for (const acao of ['nova_versao_proposta', 'revisar_proposta', 'rollback_proposta']) {
      try {
        const rows = app.findRecordsByFilter(
          'matriz_alcadas',
          "superficie = 'proposta' && acao = '" + acao + "'",
          '',
          10,
          0,
        )
        for (const r of rows) app.delete(r)
      } catch (_) {}
    }
  },
)
