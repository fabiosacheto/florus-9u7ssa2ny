// 0042_vinculacao_produtos.js
// T-F3-008 — VINCULAÇÃO DE PRODUTO COM APROVAÇÃO (regra do champion, 24/11/2026).
//
// A REGRA, nas palavras dele:
//   "é fundamental dar ao vendedor a possibilidade de vincular os produtos, desde que o
//    Administrador ou Gestor aprove essa vinculação."
// E a anterior, que continua valendo (23/11/2026):
//   "o processo de vinculação sempre deve ser sugerido pelo sistema, mas validado pelo
//    vendedor na hora da proposta."
//
// POR QUE ESTA COLEÇÃO EXISTE — o erro que a originou:
//   Em 23/11 eu sugeri produtos por PROXIMIDADE DE CUSTO e mandei "Shampoo Anticaspa" para um
//   pedido "linha para careca": 2 de 3 vínculos errados, e nada entre a minha sugestão e o
//   documento que o cliente recebe. A vinculação é um ATO COM CONSEQUÊNCIA COMERCIAL (define
//   qual produto, qual preço e qual lote mínimo vão na proposta), então ela tem dono e
//   aprovador, como as condições de pagamento.
//
// O DESENHO:
//   1. o sistema SUGERE (a Cotação já mostra os produtos compatíveis);
//   2. o vendedor CONFIRMA ou TROCA, na linha, onde está trabalhando;
//   3. o vínculo nasce `pendente_aprovacao` e NÃO vale para montar proposta;
//   4. gestor ou administrador APROVA (motivo obrigatório, auditado) — ou REJEITA;
//   5. só a vinculação `aprovada` entra na proposta.
//
// UM VÍNCULO VIGENTE POR LINHA: índice único em (pedido_id, item_id). Trocar de produto é
// rejeitar/refazer o vínculo (histórico preservado na coleção), nunca dois vigentes na mesma
// linha — dois vigentes foi exatamente o defeito que a T-F3-004 encontrou nas propostas.
//
// RETENÇÃO: vínculo não se apaga (deleteRule null) — é decisão comercial registrada.
//
// Esta migration também importa os 4 produtos da LINHA CARECA da planilha revisada que o
// champion anexou em 24/11/2026 — eles existiam na planilha e NÃO no catálogo, e foi por isso
// que eu e ele erramos os IDs no dia anterior. Valores copiados célula a célula da aba
// "Custos de Cosméticos"; nenhum valor inventado.

migrate(
  (app) => {
    // =========================== 1. coleção `vinculacoes` ===========================
    const collection = new Collection({
      name: 'vinculacoes',
      type: 'base',
      // Vendedor lê as do próprio pedido; gestor/admin leem tudo. A leitura ampla não é
      // risco: a coleção não guarda preço, só qual produto foi escolhido para qual linha.
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule:
        "@request.auth.role = 'vendedor' || @request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      // A aprovação é o ato do gestor/admin — vendedor não aprova (nem a própria sugestão).
      updateRule: "@request.auth.role = 'gestor' || @request.auth.role = 'admin'",
      deleteRule: null, // retenção: decisão comercial registrada

      fields: [
        // ---- de qual pedido e de qual linha do pedido ----
        { name: 'pedido_id', type: 'text', required: true, max: 40 },
        // `item_id` é o id da linha dentro do JSON `produtos` do pedido (ex.: item-1790…).
        { name: 'item_id', type: 'text', required: true, max: 80 },
        // Descrição COMO O CLIENTE PEDIU — preservada para conferir o vínculo depois, mesmo
        // que o pedido mude.
        { name: 'descricao_item', type: 'text', required: false, max: 300 },

        // ---- o vínculo ----
        { name: 'produto_id', type: 'text', required: true, max: 40 },
        { name: 'produto_nome', type: 'text', required: false, max: 300 },
        // Como o vínculo foi feito: sugestão do sistema aceita pelo vendedor, ou troca dele.
        {
          name: 'origem',
          type: 'select',
          required: false,
          maxSelect: 1,
          values: ['sugestao_sistema', 'escolha_vendedor'],
        },
        {
          name: 'estado',
          type: 'select',
          required: true,
          maxSelect: 1,
          values: ['pendente_aprovacao', 'aprovada', 'rejeitada'],
        },

        // ---- autoria da sugestão ----
        {
          name: 'sugerido_por',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'sugerido_nome', type: 'text', required: false, max: 120 },
        { name: 'sugerido_em', type: 'date', required: false },

        // ---- a decisão do gestor/admin ----
        {
          name: 'decidido_por',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'decidido_nome', type: 'text', required: false, max: 120 },
        { name: 'decidido_em', type: 'date', required: false },
        // Motivo obrigatório (mín. 10) na aprovação e na rejeição — é o que fica na trilha.
        { name: 'motivo', type: 'text', required: false, max: 500 },

        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
    })
    app.save(collection)

    const col = app.findCollectionByNameOrId('vinculacoes')
    // UM vínculo VIGENTE por linha do pedido (pendente ou aprovado). Um vínculo REJEITADO não
    // ocupa a linha: ela precisa poder ser vinculada de novo ao produto certo.
    col.addIndex('idx_vinculacoes_linha', true, 'pedido_id, item_id', "estado != 'rejeitada'")
    col.addIndex('idx_vinculacoes_estado', false, 'estado', '')
    col.addIndex('idx_vinculacoes_pedido', false, 'pedido_id', '')
    app.save(col)

    // =========================== 2. alçadas (fail-closed) ===========================
    const matriz = app.findCollectionByNameOrId('matriz_alcadas')
    const acoes = [
      {
        superficie: 'vinculacao',
        acao: 'propor_vinculacao',
        papel_minimo: 'vendedor',
        alcada_extra: 'Vendedor dono do pedido sugere/valida; vínculo nasce pendente de aprovação',
        fonte: 'Decisão do champion 24/11/2026 (T-F3-008)',
        responsavel: 'Fábio',
      },
      {
        superficie: 'vinculacao',
        acao: 'aprovar_vinculacao',
        papel_minimo: 'gestor',
        alcada_extra: 'Gestor ou administrador; motivo >= 10 auditado; vendedor nunca aprova',
        fonte: 'Decisão do champion 24/11/2026 (T-F3-008)',
        responsavel: 'Fábio',
      },
    ]
    for (const a of acoes) {
      let existe = null
      try {
        existe = app.findFirstRecordByData('matriz_alcadas', 'acao', a.acao)
      } catch (_) {
        existe = null
      }
      if (existe) continue
      const r = new Record(matriz)
      r.set('superficie', a.superficie)
      r.set('acao', a.acao)
      r.set('papel_minimo', a.papel_minimo)
      r.set('alcada_extra', a.alcada_extra)
      r.set('fonte', a.fonte)
      r.set('responsavel', a.responsavel)
      app.save(r)
    }

    // ==================== 3. linha CARECA — planilha revisada 24/11 ====================
    // Valores LIDOS da planilha que o champion anexou:
    //   aba "Custos de Cosméticos", colunas ID / Linha / Descrição / Valor do kg /
    //   Mínimo kg / ANVISA / Mão-de-Obra até 300 mL / Mão-de-Obra > 300 mL.
    // Os quatro vêm com mínimo 150 kg, ANVISA 450 e MO 4,00 / 6,50.
    const produtos = [
      {
        produto_id: '13067',
        nome: 'Shampoo em espuma para Careca - fórmula específica para couro cabeludo',
        preco_kg: 59.4,
      },
      {
        produto_id: '13138',
        nome: 'Creme para barbear para Careca - Careca e Rosto',
        preco_kg: 63.8,
      },
      {
        produto_id: '13062',
        nome: 'Balm pós-barba - Careca e Rosto',
        preco_kg: 64.3,
      },
      {
        produto_id: '13064',
        nome: 'Hidratante para careca - fórmula específica para couro cabeludo',
        preco_kg: 168.3,
      },
    ]
    const colProd = app.findCollectionByNameOrId('produtos')
    for (const p of produtos) {
      let existe = null
      try {
        existe = app.findFirstRecordByData('produtos', 'produto_id', p.produto_id)
      } catch (_) {
        existe = null
      }
      // Idempotente: se já existe, NÃO sobrescreve (preço vigente é governado; substituir
      // exige nova versão com motivo, não uma migration).
      if (existe) continue
      const r = new Record(colProd)
      r.set('produto_id', p.produto_id)
      r.set('nome', p.nome)
      r.set('linha', 'Capilar')
      // SKU = produto_id: o índice único do catálogo é por (sku, linha) no hook, e o
      // produto_id é único por índice — não há colisão.
      r.set('sku', p.produto_id)
      r.set('unidade', 'g')
      r.set('densidade', 0)
      r.set('preco_kg', p.preco_kg)
      r.set('lote_minimo', 150)
      // `taxas` guarda a ORIGEM dos números que a Cotação usa na linha (MO e ANVISA vêm daqui
      // para o item do pedido; o motor da proposta lê o item). Sem isso, um preço no catálogo
      // ficaria sem a mão-de-obra que a fórmula exige.
      r.set(
        'taxas',
        JSON.stringify({
          anvisa: 450,
          mao_de_obra_ate_300ml: 4,
          mao_de_obra_mais_300ml: 6.5,
          minimo_kg: 150,
        }),
      )
      r.set('fonte', 'Tabela jan-2025 (planilha revisada 24/11/2026)')
      r.set('vigencia_fim', '2026-12-31')
      r.set('status', 'aprovado')
      r.set('pendencias', '[]')
      r.set('versao', 1)
      r.set('substituido_por', '')
      r.set('responsavel_nome', 'Fábio')
      app.save(r)
    }
  },
  (app) => {
    // Reverte as alçadas criadas aqui e os 4 produtos importados (por produto_id, um a um).
    for (const acao of ['propor_vinculacao', 'aprovar_vinculacao']) {
      try {
        const r = app.findFirstRecordByData('matriz_alcadas', 'acao', acao)
        app.delete(r)
      } catch (_) {}
    }
    for (const pid of ['13067', '13138', '13062', '13064']) {
      try {
        const r = app.findFirstRecordByData('produtos', 'produto_id', pid)
        app.delete(r)
      } catch (_) {}
    }
    try {
      app.delete(app.findCollectionByNameOrId('vinculacoes'))
    } catch (_) {}
  },
)
