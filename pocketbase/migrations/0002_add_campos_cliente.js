// pocketbase/migrations/0002_add_campos_cliente.js
// Adiciona campos de dados do cliente ao pedido
// Mantém campos antigos para compatibilidade com registros existentes
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')

    const novosCampos = [
      { name: 'razao_social', type: 'text', required: false },
      { name: 'nome_fantasia', type: 'text', required: false },
      { name: 'cnpj', type: 'text', required: false },
      { name: 'inscricao_estadual', type: 'text', required: false },
      { name: 'contato_nome', type: 'text', required: false },
      { name: 'contato_cargo', type: 'text', required: false },
      { name: 'contato_celular', type: 'text', required: false },
      { name: 'contato_email', type: 'text', required: false },
      { name: 'endereco_rua', type: 'text', required: false },
      { name: 'endereco_numero', type: 'text', required: false },
      { name: 'endereco_complemento', type: 'text', required: false },
      { name: 'endereco_bairro', type: 'text', required: false },
      { name: 'endereco_cidade', type: 'text', required: false },
      { name: 'endereco_estado', type: 'text', required: false },
      { name: 'site', type: 'text', required: false },
      { name: 'redes_sociais', type: 'text', required: false },
    ]

    novosCampos.forEach((campo) => {
      if (!col.fields.getByName(campo.name)) {
        col.fields.add(new TextField(campo))
      }
    })

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('pedidos')
    const nomes = [
      'razao_social',
      'nome_fantasia',
      'cnpj',
      'inscricao_estadual',
      'contato_nome',
      'contato_cargo',
      'contato_celular',
      'contato_email',
      'endereco_rua',
      'endereco_numero',
      'endereco_complemento',
      'endereco_bairro',
      'endereco_cidade',
      'endereco_estado',
      'site',
      'redes_sociais',
    ]
    nomes.forEach((n) => {
      try {
        col.fields.removeByName(n)
      } catch (_) {}
    })
    app.save(col)
  },
)
