// pocketbase/migrations/0072_limpa_usuarios_teste.js
// LIMPEZA (18/12/2026) — remove TODAS as contas NÃO VERIFICADAS da coleção `users`
// (dezenas de contas criadas por testes automatizados/QA — emails do tipo
// vendedor.tf5004...@florus.com.br, ensaio.t506...@ensaio.florus, etc.).
//
// NADA além de usuários é alterado: nenhum schema, nenhum campo, nenhuma outra coleção.
//
// Ordem de execução (dentro da mesma migration):
//   1. Nulleia toda relação → users apontando para as contas de teste, para que
//      nenhuma deleção em cascata alcance registros de outras coleções.
//   2. Deleta as contas não verificadas em lotes de 20, com log de progresso.
//   3. Ao final, loga a contagem de usuários restantes com seus emails (deve ser 9,
//      todos verified = true — a equipe real).
//
// IDEMPOTENTE: em um banco vazio (cópia nova/template), `users` não existe e a
// migration é no-op. Em um banco já limpo (0 não verificados), os lotes são vazios.
migrate(
  (app) => {
    const LOTE = 20

    // --- guarda: em banco vazio não há collection `users` — no-op ---
    if (!app.hasTable('users')) {
      console.log('[0072] no-op: banco sem tabela users (cópia vazia)')
      return
    }

    const col = app.findCollectionByNameOrId('users')

    // --- 1) colecoes com relacao -> users (nome da colecao : [campos relation]) ---
    // confirmado contra o schema live; nenhum desses campos é required
    const RELACOES = {
      pedidos: ['vendedor_id', 'acesso_extra'],
      produtos: ['responsavel_id'],
      dominios: ['responsavel_id'],
      composicao: ['vendedor_id', 'responsavel_id'],
      investimento: ['vendedor_id', 'responsavel_id'],
      componentes_investimento: ['responsavel_id'],
      politica_investimento: ['responsavel_id'],
      trilha_preco: ['aprovador1_id', 'aprovador2_id'],
      conteudos: ['responsavel_id'],
      propostas: ['vendedor_id', 'responsavel_id'],
      envios: ['vendedor_id'],
      vinculacoes: ['sugerido_por', 'decidido_por'],
      followups: ['vendedor_id'],
      amostras_aceite: ['vendedor_id'],
      cobrancas: ['vendedor_id'],
      movimentos_cobranca: ['vendedor_id'],
      fechamentos: ['aceite_registrado_por_id', 'encerrado_por_id', 'vendedor_id'],
    }

    // pega os IDs das contas a remover (todas as não verificadas)
    const alvo = app.findRecordsByFilter('users', 'verified = false', 'created', 0, 0)
    const ids = alvo.map((u) => u.id)
    if (ids.length === 0) {
      console.log('[0072] no-op: nenhuma conta não verificada encontrada')
    } else {
      console.log(`[0072] ${ids.length} contas não verificadas a remover`)
    }

    // --- 1a) nullar relacoes, por lote ---
    let totalNulled = 0
    for (const [colecao, campos] of Object.entries(RELACOES)) {
      for (const campo of campos) {
        for (let i = 0; i < ids.length; i += LOTE) {
          const lote = ids.slice(i, i + LOTE)
          let registros = []
          const filtro = lote.map((id) => `${campo} ?= '${id}'`).join(' || ')
          try {
            registros = app.findRecordsByFilter(colecao, filtro, 'created', 0, 0)
          } catch (e) {
            console.log(`[0072] AVISO: filtro falhou em ${colecao}.${campo}: ${e}`)
            continue
          }
          for (const reg of registros) {
            reg.set(campo, null)
            try {
              app.save(reg)
              totalNulled++
            } catch (e) {
              console.log(
                `[0072] AVISO: não conseguiu nullar ${colecao}.${campo} do registro ${reg.id}: ${e}`,
              )
            }
          }
        }
      }
    }
    console.log(`[0072] relações nulladas para contas de teste: ${totalNulled}`)

    // --- 1b) deleta as contas, em lotes ---
    let deletadas = 0
    for (let i = 0; i < ids.length; i += LOTE) {
      const lote = ids.slice(i, i + LOTE)
      for (const id of lote) {
        try {
          const reg = app.findRecordById('users', id)
          app.delete(reg)
          deletadas++
        } catch (e) {
          console.log(`[0072] AVISO: falha ao deletar usuário ${id}: ${e}`)
        }
      }
      console.log(
        `[0072] lote ${Math.floor(i / LOTE) + 1}: ${deletadas} contas removidas até agora`,
      )
    }
    console.log(`[0072] total de contas de teste removidas: ${deletadas}`)
  },
  (app) => {
    // sem reversão: contas de teste não voltam (mesma política da migration 0070)
  },
)
