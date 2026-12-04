// 0057_seed_areas_handoff.js
// T-F4-005 — as 10 áreas do documento Tipos_de_Pedidos.md, com o pacote mínimo de cada uma.
//
// DECISÃO DO CHAMPION (04/12/2026): "segue com o encaminhamento de todas as áreas descritas no
// documento, como por exemplo: Financeiro, Logística, Área Técnica, Vendas, Regulatórios, PCP,
// Envase, P&D, Produção, etc."
//
// CADA PACOTE ABAIXO SAIU DE UMA LINHA DO DOCUMENTO DELE — nada foi inventado. O texto é PONTO DE
// PARTIDA: entra como pendência a corrigir na tela, e o gestor troca sem migration.
//
// `responsavel_padrao` nasce VAZIO de propósito. Sem responsável, o envio daquela área é recusado
// com "pendência nomeada" (RN-4.015) — o sistema não inventa dono.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('areas_handoff')
    const areas = [
      {
        codigo: 'vendas',
        nome: 'Vendas',
        ordem: 10,
        pacote:
          'Cliente e contatos; produtos desejados (característica, tamanho, objetivo de custo, quantidade, referência de mercado); proposta comercial e aceite; sinal pago; acompanhamento do cliente.',
      },
      {
        codigo: 'financeiro',
        nome: 'Financeiro',
        ordem: 20,
        pacote:
          'Proposta comercial assinada; dados completos do cliente; cartão do CNPJ; contrato social; documentos dos sócios; comprovante do depósito da marca no INPI; comprovante do sinal; se o cliente envia MP e embalagem parcial ou integralmente; valor do sinal e saldo a cobrar.',
      },
      {
        codigo: 'regulatorio',
        nome: 'Regulatório / Qualidade',
        ordem: 30,
        pacote:
          'Produto e categoria; país de destino; dizeres de rotulagem; artes do cliente; 5 embalagens de cada produto para validação; número do processo ANVISA. Etapa de Produto Novo: dizeres → artes → validação de embalagem → correção → nova validação → registro.',
      },
      {
        codigo: 'pd_laboratorio',
        nome: 'P&D / Laboratório',
        ordem: 40,
        pacote:
          'Produto, tamanho e quantidade; objetivo de custo; referência de mercado; amostra aprovada ou o motivo da recusa; o que o cliente escreveu sobre o projeto. Valida as embalagens (adequação ao produto e se cabe a quantidade indicada no rótulo).',
      },
      {
        codigo: 'area_tecnica',
        nome: 'Área Técnica',
        ordem: 50,
        pacote:
          'Briefing detalhado do cliente; produto de referência para copiar cheiro, sensorial e desempenho; fórmula do cliente com descrição das MPs, percentuais e metodologia (no caso de validação). Dá parecer de viabilidade técnica e legal.',
      },
      {
        codigo: 'pcp',
        nome: 'PCP',
        ordem: 60,
        pacote:
          'Quantidade e volumetria; prazo desejado; lote mínimo do produto; data-alvo do projeto. Programa produção e envase.',
      },
      {
        codigo: 'producao',
        nome: 'Produção',
        ordem: 70,
        pacote:
          'Ordem de Produção (OP); quantidade aprovada; especificação do produto; aprovação do produto conforme referência (cheiro, viscosidade, pH, cor); teste microbiológico; liberação para o envase.',
      },
      {
        codigo: 'envase',
        nome: 'Envase',
        ordem: 80,
        pacote:
          'Embalagem aprovada (foto ou protótipo de referência); quantidades a envasar; particularidades de montagem (caixa, cartão, celofane, lacre, etiqueta, bula); caixa de transporte personalizada; paletização ou caixa master. Gera o relatório do envase: itens envasados, sobras e perdas.',
      },
      {
        codigo: 'compras_estoque',
        nome: 'Compras / Estoque',
        ordem: 90,
        pacote:
          'MPs e embalagens a comprar; o que o cliente fornece; o que já existe em estoque; 10% a mais do necessário; aprovação das embalagens recebidas (apresentação, decoração e componentes completos); lançamento no ERP depois de conferidas.',
      },
      {
        codigo: 'logistica',
        nome: 'Logística',
        ordem: 100,
        pacote:
          'Nota Fiscal (Retorno de Mercadoria na industrialização; Produto Acabado no Full Service); transportadora indicada pelo cliente; fotos antes e depois do embarque; número da postagem; retirada na Florus quando for o caso.',
      },
    ]

    for (const a of areas) {
      let existente = null
      try {
        existente = app.findFirstRecordByData('areas_handoff', 'codigo', a.codigo)
      } catch (_) {
        existente = null
      }
      if (existente) continue
      const r = new Record(col)
      r.set('codigo', a.codigo)
      r.set('nome', a.nome)
      r.set('pacote', a.pacote)
      r.set('ordem', a.ordem)
      r.set('responsavel_padrao', '')
      r.set('prazo_padrao_dias', 0)
      r.set('ativo', true)
      app.save(r)
    }
    console.log('0057: 10 áreas de encaminhamento semeadas (responsável vazio — pendência nomeada)')
  },
  (app) => {
    // reversão: as áreas semeadas saem; as criadas pelo gestor ficam
    const codigos = [
      'vendas',
      'financeiro',
      'regulatorio',
      'pd_laboratorio',
      'area_tecnica',
      'pcp',
      'producao',
      'envase',
      'compras_estoque',
      'logistica',
    ]
    for (const c of codigos) {
      try {
        const r = app.findFirstRecordByData('areas_handoff', 'codigo', c)
        app.delete(r)
      } catch (_) {}
    }
  },
)
