// pocketbase/hooks/seguranca_usuarios.js
// SEGURANÇA (18/12/2026) — papel, área, e-mail e verificação de usuário só pelo administrador.
//
// O problema: a regra de update de `users` deixa o próprio usuário editar o próprio registro.
// Sem esta trava, um vendedor mudava o próprio `role` para admin, ou o próprio `areas` para
// "financeiro" e passava a ver valores. Agora:
//   - UPDATE: só o admin (ou superusuário) muda role, areas, email ou verified. Nome, avatar e
//     senha continuam livres para o próprio usuário.
//   - CREATE: o gestor só cria vendedor, lead ou usuário de área (sem papel). Gestor e admin só
//     o admin cria.
// Toda negativa vai para a auditoria e devolve 403 em português.
//
// LIÇÃO JSVM: toda a lógica INLINE no callback (sem funções no topo do arquivo).

onRecordUpdateRequest((e) => {
  if (e.hasSuperuserAuth()) return e.next()

  const ator = e.auth
  const papel = ator ? ator.getString('role') : ''
  if (papel === 'admin') return e.next()

  const rec = e.record
  const orig = rec.original()
  const protegidos = ['role', 'areas', 'email', 'verified']
  const mudou = []
  for (const campo of protegidos) {
    if (String(rec.get(campo) ?? '') !== String(orig.get(campo) ?? '')) mudou.push(campo)
  }
  if (mudou.length === 0) return e.next()

  try {
    const aud = new Record($app.findCollectionByNameOrId('auditoria'))
    aud.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    aud.set('ator_id', ator ? ator.id : '')
    aud.set('ator_nome', ator ? ator.getString('name') || ator.getString('email') : '')
    aud.set('ator_papel', papel || 'sem_papel')
    aud.set('acao', 'alterar_usuario')
    aud.set('campo', mudou.join(',').slice(0, 60))
    aud.set(
      'antes',
      mudou
        .map((c) => c + '=' + String(orig.get(c) ?? ''))
        .join('; ')
        .slice(0, 2000),
    )
    aud.set(
      'depois',
      mudou
        .map((c) => c + '=' + String(rec.get(c) ?? ''))
        .join('; ')
        .slice(0, 2000),
    )
    aud.set(
      'motivo',
      'Tentativa de alterar dado protegido do usuário ' + rec.id + ' sem ser administrador',
    )
    aud.set('resultado', 'negado')
    $app.save(aud)
  } catch (err) {
    console.error('seguranca_usuarios: falha ao registrar a negativa', err)
  }

  throw new ForbiddenError(
    'Somente o administrador pode alterar papel, área, e-mail ou verificação de usuário.',
  )
}, 'users')

onRecordCreateRequest((e) => {
  if (e.hasSuperuserAuth()) return e.next()

  const ator = e.auth
  const papel = ator ? ator.getString('role') : ''
  if (papel === 'admin') return e.next()

  const novoPapel = e.record.getString('role')
  if (
    papel === 'gestor' &&
    (novoPapel === '' || novoPapel === 'vendedor' || novoPapel === 'lead')
  ) {
    return e.next()
  }

  try {
    const aud = new Record($app.findCollectionByNameOrId('auditoria'))
    aud.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    aud.set('ator_id', ator ? ator.id : '')
    aud.set('ator_nome', ator ? ator.getString('name') || ator.getString('email') : '')
    aud.set('ator_papel', papel || 'sem_papel')
    aud.set('acao', 'criar_usuario')
    aud.set('campo', 'role')
    aud.set('antes', '')
    aud.set('depois', 'role=' + novoPapel)
    aud.set('motivo', 'Tentativa de criar usuário com papel acima do permitido')
    aud.set('resultado', 'negado')
    $app.save(aud)
  } catch (err) {
    console.error('seguranca_usuarios: falha ao registrar a negativa', err)
  }

  throw new ForbiddenError('Somente o administrador pode criar usuário gestor ou administrador.')
}, 'users')
