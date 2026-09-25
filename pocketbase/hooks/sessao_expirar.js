// pocketbase/hooks/sessao_expirar.js
// T-F1-008 — FERRAMENTA DE TESTE (cenário 2: sessão expirada).
// POST /backend/v1/teste/expirar-sessao
// Invalida os tokens de autenticação emitidos ANTES de agora para a coleção
// `users`, sem derrubar o backend e sem tocar em dados. PocketBase guarda um
// único segredo de assinatura por coleção; ao rotacioná-lo, todo token antigo
// passa a falhar na próxima verificação de assinatura (401) — exatamente o
// efeito de uma sessão expirada. Novos logins continuam funcionando.
//
// Uso: POST com { "dias": 0 } (padrão) — qualquer valor >= 0.
// Proteção: exige header X-Teste-Setup com o valor do segredo
// TESTE_SETUP_TOKEN (configurado no Skip Cloud). Sem ele, 403.
//
// ATENÇÃO JSVM: toda a lógica fica INLINE no callback — declarações de nível
// superior não são visíveis dentro do callback (pool de VMs separado).

routerAdd(
  'POST',
  '/backend/v1/teste/expirar-sessao',
  (e) => {
    const esperado = $secrets.get('TESTE_SETUP_TOKEN') || ''
    const recebido = e.request.header.get('X-Teste-Setup') || ''
    if (esperado === '' || recebido !== esperado) {
      throw new ForbiddenError('Ação de teste não autorizada.')
    }

    const col = $app.findCollectionByNameOrId('users')
    const antes = col.authToken.secret

    // Rotação do segredo de assinatura do authToken: tokens antigos (emitidos
    // antes de agora) passam a falhar na verificação → 401 no próximo save.
    col.authToken.secret =
      'rot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    $app.save(col)

    return e.json(200, {
      ok: true,
      acao: 'rotacao_authToken_secret_users',
      segredo_rotacionado: antes !== col.authToken.secret,
      efeito: 'tokens emitidos antes de agora deixam de validar (401); novo login emite token novo',
    })
  },
  $apis.guest(),
)
