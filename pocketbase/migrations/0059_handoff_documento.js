// 0059_handoff_documento.js
// T-F4-005 — A PROPOSTA VAI NO PACOTE (consideração do champion, 04/12/2026).
//
// PALAVRAS DELE: "cada área deve receber a proposta para saber exatamente o que o cliente comprou e o
// que a Florus deve fazer. Para as áreas que não têm relação com o comercial ou o financeiro, não é
// necessário informar valores."
//
// E a decisão dele sobre a trava: "Sim — regra no servidor: a área sem permissão recebe erro ao
// pedir os valores."
//
// COMO FICA:
//   • `areas_handoff.ve_valor` — a área recebe a proposta COM valores (Vendas e Financeiro).
//     As outras 8 recebem a proposta SEM o bloco de investimento, sem totais e sem condição de
//     pagamento.
//   • `handoff_documentos` — o documento entregue, em DUAS LINHAS quando a área vê valor:
//       versao='com_valor'  → RLS só gestor, admin, e quem é de Vendas ou Financeiro
//       versao='sem_valor'  → RLS só gestor, admin e quem é da própria área
//     O valor NÃO é escondido na tela: ele fica numa linha que a área sem permissão não consegue
//     ler (a regra vive no servidor, como ele pediu).
//
// POR QUE COLEÇÃO SEPARADA: se o documento com valor morasse em `handoffs`, qualquer pessoa da área
// com papel de vendedor leria o registro inteiro pela API. Esconder na tela não é bloquear.

migrate(
  (app) => {
    // ---------------------------------------------------------------- areas_handoff.ve_valor
    const areas = app.findCollectionByNameOrId('areas_handoff')
    if (!areas.fields.getByName('ve_valor')) {
      areas.fields.add(new BoolField({ name: 've_valor', required: false }))
      app.save(areas)
    }
    // Vendas e Financeiro veem valor; as outras oito não
    for (const codigo of ['vendas', 'financeiro']) {
      try {
        const r = app.findFirstRecordByData('areas_handoff', 'codigo', codigo)
        r.set('ve_valor', true)
        app.save(r)
      } catch (_) {}
    }
    for (const codigo of [
      'regulatorio',
      'pd_laboratorio',
      'area_tecnica',
      'pcp',
      'producao',
      'envase',
      'compras_estoque',
      'logistica',
    ]) {
      try {
        const r = app.findFirstRecordByData('areas_handoff', 'codigo', codigo)
        r.set('ve_valor', false)
        app.save(r)
      } catch (_) {}
    }

    // ---------------------------------------------------------------- handoff_documentos
    if (!app.hasTable('handoff_documentos')) {
      const docs = new Collection({
        name: 'handoff_documentos',
        type: 'base',
        // A REGRA PEDIDA POR ELE: a área sem permissão não lê o documento com valor.
        // `com_valor`: só gestor, admin, Vendas e Financeiro.
        // `sem_valor`: gestor, admin e a própria área dona do encaminhamento.
        listRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (versao = 'com_valor' && (@request.auth.areas = 'vendas' || @request.auth.areas = 'financeiro')) || (versao = 'sem_valor' && @request.auth.areas = area)",
        viewRule:
          "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (versao = 'com_valor' && (@request.auth.areas = 'vendas' || @request.auth.areas = 'financeiro')) || (versao = 'sem_valor' && @request.auth.areas = area)",
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: 'handoff_record', type: 'text', required: true, max: 20 },
          { name: 'handoff_id', type: 'text', required: false, max: 40 },
          { name: 'pedido_id', type: 'text', required: false, max: 40 },
          { name: 'proposta_id', type: 'text', required: false, max: 60 },
          { name: 'proposta_versao', type: 'number', required: false, min: 0, onlyInt: true },
          { name: 'area', type: 'text', required: true, max: 60 },
          {
            name: 'versao',
            type: 'select',
            required: true,
            maxSelect: 1,
            values: ['com_valor', 'sem_valor'],
          },
          { name: 'documento', type: 'text', required: false, max: 30000 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_handoff_doc_unico ON handoff_documentos (handoff_record, versao)',
          'CREATE INDEX idx_handoff_doc_area ON handoff_documentos (area)',
        ],
      })
      app.save(docs)
    }
    console.log('0059: ve_valor por área + handoff_documentos com trava de valor no servidor')
  },
  (app) => {
    try {
      app.deleteTable('handoff_documentos')
    } catch (_) {}
    try {
      const areas = app.findCollectionByNameOrId('areas_handoff')
      try {
        areas.fields.removeByName('ve_valor')
      } catch (_) {}
      app.save(areas)
    } catch (_) {}
  },
)
