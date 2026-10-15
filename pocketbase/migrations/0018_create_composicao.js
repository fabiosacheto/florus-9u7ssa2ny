/* T-F2-003 — Composição por produto e cálculo de lote (SPEC-2-002, onda 3).
   Coleção `composicao`: linhas de composição vinculadas ao pedido da Fase 1.
   RLS espelha pedidos (vendedor só as suas; gestor/admin tudo; exclusão bloqueada — retenção).
   Campos de cálculo gravados pelo hook server-side (validacao_composicao, migration 0019):
   quantidade_kg, lote_minimo_kg, dentro_do_minimo, lote_sugerido_kg, lote_sugerido_un,
   regra_aplicada, alerta, estado calculado/nao_calculavel/revisao_necessaria. */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'composicao',
      type: 'base',
      listRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      viewRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      createRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || @request.auth.role = 'vendedor'",
      updateRule:
        "@request.auth.role = 'gestor' || @request.auth.role = 'admin' || (vendedor_id = @request.auth.id && @request.auth.role = 'vendedor')",
      deleteRule: null, // retenção — exclusão física nunca (padrão Fase 1/2)
      fields: [
        { name: 'pedido_id', type: 'text', required: true },
        { name: 'vendedor_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'produto_id', type: 'text', required: true }, // ID da tabela jan-2025 (catálogo)
        { name: 'produto_nome', type: 'text', required: true },
        { name: 'sku', type: 'text' },
        { name: 'linha', type: 'text' },
        // volumetria declarada pelo vendedor
        { name: 'unidade', type: 'select', values: ['mL', 'g'], maxSelect: 1 },
        { name: 'tamanho', type: 'number', onlyInt: false },
        { name: 'quantidade', type: 'number', onlyInt: true },
        // resultado do cálculo (hook server-side — nunca confiar no cliente)
        { name: 'densidade', type: 'number', onlyInt: false },
        { name: 'quantidade_kg', type: 'number', onlyInt: false },
        { name: 'lote_minimo_kg', type: 'number', onlyInt: false },
        { name: 'dentro_do_minimo', type: 'bool' },
        { name: 'lote_sugerido_kg', type: 'number', onlyInt: false },
        { name: 'lote_sugerido_un', type: 'number', onlyInt: true },
        { name: 'regra_aplicada', type: 'text' }, // "pedido_do_cliente" | "lote_minimo"
        { name: 'alerta', type: 'text' }, // alerta nomeado ao vendedor (vazio = sem alerta)
        {
          name: 'estado',
          type: 'select',
          values: ['calculado', 'nao_calculavel', 'revisao_necessaria'],
          maxSelect: 1,
        },
        { name: 'pendencias', type: 'json', maxSize: 0 },
        { name: 'fomula_usada', type: 'text' }, // fórmula visível (CA-2-009)
        { name: 'fonte', type: 'text' }, // fonte do preço/densidade (catálogo)
        { name: 'motivo_ajuste', type: 'text' }, // exceção auditada (RN-2.008)
        { name: 'responsavel_id', type: 'relation', collectionId: '_pb_users_auth_', maxSelect: 1 },
        { name: 'responsavel_nome', type: 'text' },
        { name: 'versao', type: 'number', onlyInt: true },
        { name: 'substituido_por', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_composicao_pedido ON composicao (pedido_id)',
        'CREATE INDEX idx_composicao_produto ON composicao (produto_id)',
        'CREATE INDEX idx_composicao_estado ON composicao (estado)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('composicao')
    app.delete(col)
  },
)
