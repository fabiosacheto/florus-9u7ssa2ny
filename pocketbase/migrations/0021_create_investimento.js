/* T-F2-005 — Cálculo de investimento, componentes e comparação com política
   (SPEC-2-003, onda 5; CA-2-013/014/017).
   Coleção `investimento`: resultado do cálculo por pedido — total por linha e por
   projeto com componentes SEPARADOS e incluído/excluído/pendente explícitos (RN-2.011).
   Insumos do champion (19/10): componentes = formulação (custo da Cotação) + Anvisa +
   serviços adicionais da tabela jan-2025 (Lacre 0,60 · Montagem caixa 2,50 ·
   Rotulagem 0,60 · Celofane 1,00), cada um com nome, valor e impacto no total —
   transparência para vendedor e cliente. Componente sem regra → pendente, NUNCA estimado.
   Política (I6 do champion): ainda não cadastrada → comparação nasce em
   revisao_de_preco (RN-2.012/2.014), sem número publicado; versão anterior preservada.
   RLS espelha composicao/pedidos; exclusão bloqueada (retenção, padrão Fase 1/2).
   O hook calculo_investimento (0022) grava os campos de cálculo — nunca confiar no cliente. */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'investimento',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      createRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
      updateRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      deleteRule: null, // retenção — exclusão física nunca
      fields: [
        { name: 'pedido_id', type: 'text', required: true },
        { name: 'vendedor_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        // totais (hook server-side)
        { name: 'total_linhas', type: 'json', maxSize: 0 }, // [{item_id, produto, total, componentes:{...}}]
        { name: 'total_projeto', type: 'number', onlyInt: false },
        { name: 'componentes_projeto', type: 'json', maxSize: 0 }, // {formulacao, anvisa, lacre, montagem_caixa, rotulagem, celofane, pendentes:[]}
        { name: 'componentes_resumo', type: 'text' }, // texto legível por linha (transparência)
        {
          name: 'estado',
          type: 'select',
          values: ['calculado', 'revisao_de_preco', 'excecao', 'aprovado'],
          maxSelect: 1,
        },
        { name: 'pendencias', type: 'json', maxSize: 0 }, // nomeadas: politica_ausente, fonte_divergente:...
        { name: 'comparacao', type: 'text' }, // regra usada ou motivo de revisao_de_preco
        { name: 'fomula_usada', type: 'text' },
        { name: 'fonte', type: 'text' },
        { name: 'responsavel_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'responsavel_nome', type: 'text' },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_investimento_pedido ON investimento (pedido_id)',
        'CREATE INDEX idx_investimento_estado ON investimento (estado)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('investimento')
    app.delete(col)
  },
)
