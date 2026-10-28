// pocketbase/migrations/0033_seed_conteudos.js
// T-F3-001 — semente da estrutura de blocos aprovada pelo champion (2026-10-28).
// Decisão registrada: 6 blocos de proposta + 5 blocos de folder; gestor/admin aprova
// todos os blocos; três fontes declaradas por bloco; vigência padrão 31/12/2026
// editável por bloco.
// A semente cria os blocos como RASCUNHO (sem corpo/fonte) — cada um nasce com
// pendência nomeada (campo_minimo_ausente:corpo, fonte_nao_declarada) e fica invisível
// ao vendedor até o responsável escrever o texto e aprovar (RN-3.001/3.002).
// O conteúdo real é insumo da T-F3-002 (migração e aprovação do conteúdo piloto).
// Idempotente: não recria bloco de mesmo tipo+bloco que já exista.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('conteudos')
    const VIGENCIA = '2026-12-31 00:00:00.000Z'
    const blocos = [
      { tipo: 'proposta', bloco: 'capa', titulo: 'Capa', ordem: 1 },
      { tipo: 'proposta', bloco: 'entendimento', titulo: 'Entendimento da necessidade', ordem: 2 },
      { tipo: 'proposta', bloco: 'escopo', titulo: 'Escopo do projeto', ordem: 3 },
      {
        tipo: 'proposta',
        bloco: 'investimento',
        titulo: 'Investimento e composição de custos',
        ordem: 4,
      },
      { tipo: 'proposta', bloco: 'condicoes', titulo: 'Condições comerciais e validade', ordem: 5 },
      { tipo: 'proposta', bloco: 'proximos_passos', titulo: 'Próximos passos', ordem: 6 },
      { tipo: 'folder', bloco: 'capa', titulo: 'Capa / identidade Florus', ordem: 1 },
      { tipo: 'folder', bloco: 'linhas', titulo: 'Linhas de produto', ordem: 2 },
      { tipo: 'folder', bloco: 'produtos_destaque', titulo: 'Produtos em destaque', ordem: 3 },
      { tipo: 'folder', bloco: 'alegacoes', titulo: 'Alegações aprovadas', ordem: 4 },
      { tipo: 'folder', bloco: 'contato', titulo: 'Contato e rodapé', ordem: 5 },
    ]
    for (const b of blocos) {
      let existentes = []
      try {
        existentes = app.findRecordsByFilter(
          'conteudos',
          "tipo = '" + b.tipo + "' && bloco = '" + b.bloco + "'",
          '',
          1,
          0,
        )
      } catch (err) {
        existentes = []
      }
      if (existentes.length > 0) continue
      // sequência do conteudo_id por tipo
      let maxSeq = 0
      const prefixo = b.tipo === 'folder' ? 'FOLD-' : 'PROP-'
      try {
        const todos = app.findRecordsByFilter('conteudos', "tipo = '" + b.tipo + "'", '', 500, 0)
        for (const t of todos) {
          const s = t.getString('conteudo_id')
          if (s.indexOf(prefixo) === 0) {
            const n = parseInt(s.slice(prefixo.length), 10)
            if (!isNaN(n) && n > maxSeq) maxSeq = n
          }
        }
      } catch (err) {
        maxSeq = 0
      }
      const rec = new Record(col)
      rec.set('conteudo_id', prefixo + String(maxSeq + 1).padStart(4, '0'))
      rec.set('tipo', b.tipo)
      rec.set('bloco', b.bloco)
      rec.set('titulo', b.titulo)
      rec.set('corpo', '')
      rec.set('fonte', '')
      rec.set('vigencia_fim', VIGENCIA)
      rec.set('status', 'rascunho')
      rec.set('pendencias', JSON.stringify(['campo_minimo_ausente:corpo', 'fonte_nao_declarada']))
      rec.set('versao', 1)
      rec.set('ordem', b.ordem)
      rec.set('responsavel_nome', 'estrutura aprovada pelo champion 2026-10-28')
      app.save(rec)
    }
  },
  (app) => {
    // down: remove apenas as sementes desta migration (blocos ainda sem corpo)
    try {
      const seeds = app.findRecordsByFilter(
        'conteudos',
        "responsavel_nome = 'estrutura aprovada pelo champion 2026-10-28'",
        '',
        100,
        0,
      )
      for (const s of seeds) app.delete(s)
    } catch (_) {}
  },
)
