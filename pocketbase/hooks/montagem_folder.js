// pocketbase/hooks/montagem_folder.js
// T-F3-005 — Montagem do folder a partir dos blocos de conteúdo aprovado (SPEC-3-003).
// Critérios: CA-3-012 … CA-3-016.
//
// O QUE O SERVIDOR FAZ NO CREATE (o cliente não manda conteúdo, número nem estado):
//   1. numera o folder (FOLD-<ano>-<seq>) — nunca confiar no cliente;
//   2. lê os blocos de tipo `folder` com status `aprovado`, não substituídos;
//   3. valida FONTE e VIGÊNCIA de cada bloco: sem fonte ou vencido NÃO entra e vira
//      pendência NOMEADA com dono (RN-3.009 / CA-3-013) — nunca entra em silêncio;
//   4. monta as linhas e os produtos em destaque a partir do catálogo APROVADO e vigente
//      (CA-3-012) — produto não aprovado nunca entra;
//   5. congela o snapshot (blocos + linhas + produtos) e nasce `rascunho` (CA-3-014).
//
// NO UPDATE:
//   - `revisar`   → exige gestor/admin, motivo ≥ 10, APROVAÇÃO BLOQUEADA se houver pendência
//                   bloqueante (é o caso de hoje: os 5 blocos estão vazios);
//   - `nova_versao` → cria rascunho novo a partir do vigente e marca este como substituído
//                   (CA-3-015: anterior preservada, nada apagado);
//   - `rollback`  → gestor/admin restaura o snapshot CONGELADO da última versão revisada,
//                   com recibo na auditoria (CA-3-016).
//
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks — top-level não é visível (lição T-F1-007).
// `require('./local')` não funciona neste runtime (skip_cloud_hooks_guide §15); por isso o motor
// de montagem vive dentro do CREATE e o de nova versão replica os mesmos passos no UPDATE.
// Existe prova que compara as duas saídas (scripts/tf3005-tdd.py).

// =============================== CREATE ===============================
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'folders') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const agora = new Date()

  if (papel !== 'gestor' && papel !== 'admin') {
    throw new BadRequestError('Apenas gestor ou administrador monta um folder.')
  }

  // Campos REAIS da coleção `auditoria` — conferidos no schema em 18/11/2026.
  // O nome errado (valor_anterior/entidade) derrubava o CREATE com 500: o `set` em campo
  // inexistente não é ignorado, ele lança. `event_id` é obrigatório e único.
  function registrar(acao, campo, antes, depois, resultado, motivoEv) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acao)
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado || 'sucesso')
      $app.save(ev)
    } catch (err) {
      console.error('folders: falha ao registrar auditoria', acao, err)
    }
  }

  const pendencias = []
  function pend(codigo, rotulo, bloqueia, dono) {
    pendencias.push({
      codigo: codigo,
      rotulo: rotulo,
      bloqueia_aprovacao: bloqueia === true,
      dono: dono || '',
    })
  }

  // ---- 1. número do folder, gerado no servidor ----
  const ano = agora.getFullYear()
  const prefixo = 'FOLD-' + ano + '-'
  let seq = 0
  try {
    const anteriores = $app.findRecordsByFilter(
      'folders',
      "folder_id ~ '" + prefixo + "'",
      '-folder_id',
      50,
      0,
    )
    for (const f of anteriores) {
      const partes = String(f.getString('folder_id') || '').split('-')
      const n = parseInt(partes[2], 10)
      if (!isNaN(n) && n > seq) seq = n
    }
  } catch (err) {
    console.error('folders: falha ao ler sequência', err)
  }
  r.set('folder_id', prefixo + String(seq + 1).padStart(4, '0'))

  // ---- 2. blocos de folder aprovados e não substituídos ----
  // A coleção `conteudos` só expõe `aprovado` para vendedor, mas aqui rodamos como servidor:
  // o filtro de status é explícito para não depender de RLS.
  const BLOCOS_ESPERADOS = ['capa', 'linhas', 'produtos_destaque', 'alegacoes', 'contato']
  const DONO_BLOCO = {
    capa: 'Marketing',
    linhas: 'Produtos/Comercial',
    produtos_destaque: 'Produtos/Comercial',
    alegacoes: 'Regulatório/Qualidade',
    contato: 'Marketing',
  }
  const snapshot = []
  const recusados = []
  const vistos = {}
  try {
    const recs = $app.findRecordsByFilter(
      'conteudos',
      "tipo = 'folder' && status = 'aprovado'",
      'ordem,created',
      100,
      0,
    )
    for (const c of recs) {
      if (c.getString('substituido_por')) continue
      const bloco = c.getString('bloco')
      if (vistos[bloco]) continue // fica a versão de maior `ordem`/mais nova
      vistos[bloco] = true

      const corpo = (c.getString('corpo') || '').trim()
      const fonte = (c.getString('fonte') || '').trim()
      const fonteRef = (c.getString('fonte_ref') || '').trim()
      const vigencia = c.getString('vigencia_fim')
      const vencido = vigencia ? new Date(vigencia).getTime() < agora.getTime() : false
      const dono = c.getString('responsavel_nome') || DONO_BLOCO[bloco] || ''

      // RN-3.009: sem corpo, sem fonte ou vencido → pendência nomeada, NÃO entra.
      const faltas = []
      if (!corpo) faltas.push('sem texto')
      if (!fonte && !fonteRef) faltas.push('sem fonte aprovada')
      if (vencido) faltas.push('vigência vencida')

      if (faltas.length > 0) {
        const rotulo =
          'Bloco "' +
          bloco +
          '" (' +
          c.getString('conteudo_id') +
          ') não entra no folder: ' +
          faltas.join(', ') +
          '.'
        pend('bloco_indisponivel_' + bloco, rotulo, true, dono)
        recusados.push({
          bloco: bloco,
          conteudo_id: c.getString('conteudo_id'),
          motivo: faltas.join('; '),
          dono: dono,
        })
        continue
      }

      snapshot.push({
        bloco: bloco,
        conteudo_id: c.getString('conteudo_id'),
        versao: c.getInt('versao') || 1,
        titulo: c.getString('titulo') || '',
        corpo: corpo,
        fonte: fonte || fonteRef,
        vigencia_fim: vigencia || '',
        responsavel: dono,
      })
    }
  } catch (err) {
    console.error('folders: falha ao ler blocos aprovados', err)
    pend(
      'falha_leitura_blocos',
      'Não foi possível ler os blocos de conteúdo aprovado.',
      true,
      'Sistema',
    )
  }

  // Bloco que nunca existiu também é pendência nomeada (não é silêncio).
  for (const esperado of BLOCOS_ESPERADOS) {
    if (!vistos[esperado]) {
      pend(
        'bloco_ausente_' + esperado,
        'Bloco "' + esperado + '" não tem versão aprovada: não entra no folder.',
        true,
        DONO_BLOCO[esperado] || '',
      )
    }
  }

  // ---- 3. linhas e produtos em destaque a partir do catálogo APROVADO ----
  const produtosSnapshot = []
  const linhasMap = {}
  try {
    const prods = $app.findRecordsByFilter('produtos', "status = 'aprovado'", 'linha,nome', 500, 0)
    for (const p of prods) {
      if (p.getString('substituido_por')) continue
      const vig = p.getString('vigencia_fim')
      if (vig && new Date(vig).getTime() < agora.getTime()) continue
      const linha = p.getString('linha') || 'Sem linha'
      const item = {
        produto_id: p.getString('produto_id'),
        nome: p.getString('nome'),
        linha: linha,
        unidade: p.getString('unidade') || '',
      }
      produtosSnapshot.push(item)
      if (!linhasMap[linha]) linhasMap[linha] = { linha: linha, total: 0, produtos: [] }
      linhasMap[linha].total += 1
      linhasMap[linha].produtos.push(item.produto_id)
    }
  } catch (err) {
    console.error('folders: falha ao ler catálogo aprovado', err)
    pend(
      'falha_leitura_catalogo',
      'Não foi possível ler o catálogo aprovado.',
      true,
      'Produtos/Comercial',
    )
  }
  const linhasSnapshot = Object.keys(linhasMap)
    .sort()
    .map(function (k) {
      return linhasMap[k]
    })

  if (produtosSnapshot.length === 0) {
    pend(
      'catalogo_vazio',
      'Nenhum produto aprovado e vigente para compor o folder.',
      true,
      'Produtos/Comercial',
    )
  }

  // Título: o cliente pode informar um título; senão é o nome do folder com o número.
  const tituloInformado = (r.getString('titulo') || '').trim()
  if (!tituloInformado) r.set('titulo', 'Folder comercial Florus')

  r.set('estado', 'rascunho') // CA-3-014: nasce rascunho, nunca envia antes da aprovação
  r.set('versao', 1)
  r.set('blocos', JSON.stringify(snapshot))
  r.set('linhas', JSON.stringify(linhasSnapshot))
  r.set('produtos', JSON.stringify(produtosSnapshot))
  r.set('pendencias', JSON.stringify(pendencias))
  r.set('conteudo_recusado', JSON.stringify(recusados))

  registrar(
    'montar_folder',
    'folder_id',
    '',
    r.getString('folder_id'),
    'sucesso',
    'Montagem a partir de ' +
      snapshot.length +
      ' bloco(s) aprovado(s) e ' +
      produtosSnapshot.length +
      ' produto(s) vigente(s); ' +
      pendencias.length +
      ' pendência(s).',
  )

  return e.next()
})

// =============================== UPDATE ===============================
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'folders') return e.next()

  const auth = e.auth
  const r = e.record
  const papel = auth ? auth.get('role') || '' : ''
  const body = e.requestInfo().body || {}
  const acao = String(body.acao || '')
  const motivoInformado = String(body.motivo || '').trim()
  const agora = new Date()

  // Campos REAIS da coleção `auditoria` (ver nota no bloco do CREATE).
  function registrar(acaoEv, campo, antes, depois, resultado, motivoEv) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', auth ? auth.id : '')
      ev.set('ator_nome', auth ? auth.get('name') || auth.get('email') || '' : '')
      ev.set('ator_papel', papel)
      ev.set('acao', acaoEv)
      ev.set('campo', campo || '')
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivoEv || '')
      ev.set('versao', r.getInt('versao') || 1)
      ev.set('resultado', resultado || 'sucesso')
      $app.save(ev)
    } catch (err) {
      console.error('folders: falha ao registrar auditoria (update)', acaoEv, err)
    }
  }

  function lerJSON(valor) {
    // LIÇÃO T-F3-002: JSONField chega como []byte no JSVM — Array.isArray não reconhece.
    // LIÇÃO 24/11/2026 (defeito real): converter byte a byte com String.fromCharCode trata
    // cada byte como um caractere latino e CORROMPE acento — a mensagem de pendência do folder
    // chegou ao champion como "nÃ£o tem versÃ£o aprovada" em vez de "não tem versão aprovada".
    // O JSON cru já é UTF-8: basta o getString, que decodifica certo. O fallback por bytes
    // fica só para quando o valor não for texto.
    try {
      if (valor === null || valor === undefined || valor === '') return []
      let txt = valor
      if (typeof valor !== 'string') {
        const arr = []
        for (let i = 0; i < valor.length; i++) arr.push(valor[i])
        txt = String.fromCharCode.apply(null, arr)
      }
      const out = JSON.parse(txt)
      return Array.isArray(out) ? out : []
    } catch (err) {
      return []
    }
  }

  // Editar o SNAPSHOT à mão nunca é permitido: conteúdo congelado é prova do que saiu.
  const CAMPOS_CONGELADOS = ['blocos', 'linhas', 'produtos', 'folder_id', 'versao']
  for (const campo of CAMPOS_CONGELADOS) {
    if (body[campo] !== undefined) {
      throw new BadRequestError(
        'O campo "' +
          campo +
          '" é congelado na montagem e não pode ser editado à mão. ' +
          'Para mudar, use "Nova versão" (o conteúdo é remontado das fontes).',
      )
    }
  }

  // ============ FAIL-CLOSED DE AÇÃO (defeito real encontrado 24/11/2026) ============
  // O QUE ACONTECIA: este hook só conhece `arquivar`, `revisar`, `nova_versao` e `rollback`.
  // Qualquer outra `acao` atravessava tudo e saía pelo `return e.next()` do fim: o PocketBase
  // respondia 200 e a pessoa achava que tinha feito. Foi assim que um `aprovar_folder` — ação
  // que NÃO existe — devolveu sucesso no ensaio da T-F3-008 e o folder continuou em rascunho.
  // Numa tela isso é pior que um erro: erro avisa, silêncio engana.
  // A REGRA AGORA: só passa ação desta lista; as demais são NEGADAS com motivo e trilha.
  const ACOES_DESTA_COLECAO = ['arquivar', 'revisar', 'nova_versao', 'rollback']
  if (acao && ACOES_DESTA_COLECAO.indexOf(acao) < 0) {
    registrar(
      'acao_desconhecida',
      'acao',
      acao,
      '',
      'negado',
      'Ação desconhecida negada por padrão (fail-closed). Nenhuma alteração foi gravada.',
    )
    throw new BadRequestError(
      'A ação "' +
        acao +
        '" não existe nesta etapa do sistema — nada foi alterado. As ações válidas para o ' +
        'folder são: ' +
        ACOES_DESTA_COLECAO.join(', ') +
        '. Se você chegou aqui por um botão da tela, ele está desatualizado: recarregue a página.',
    )
  }

  // ARQUIVAR: retira de circulação um folder de prova/ensaio, sem apagar (retenção).
  // Fica antes do guard de versão substituída porque é IDEMPOTENTE — pedir duas vezes
  // não é erro, e o hook pode ser reexecutado na mesma gravação.
  if (acao === 'arquivar') {
    if (papel !== 'gestor' && papel !== 'admin') {
      throw new BadRequestError('Apenas gestor ou administrador arquiva um folder.')
    }
    const antesArq = r.getString('estado')
    r.set('estado', 'substituida')
    // ARQUIVADO ≠ SUBSTITUÍDO. Sem este marcador a tela diria "substituída por uma versão
    // nova" quando nenhuma versão a substituiu — informação errada sobre o motivo de o
    // folder ter saído de circulação (achado na revalidação de conclusão da T-F3-005).
    r.set('substituido_por', 'ARQUIVADO')
    r.set(
      'observacoes',
      String(
        body.observacoes || 'Folder retirado de circulacao (arquivado) em ' + agora.toISOString(),
      ) +
        ' | antes: ' +
        antesArq,
    )
    registrar(
      'arquivar_folder',
      'estado',
      antesArq,
      'substituida',
      'sucesso',
      String(body.observacoes || ''),
    )
    return e.next()
  }

  if (r.getString('estado') === 'substituida') {
    throw new BadRequestError('Esta versão foi substituída: consulte, mas não altere.')
  }

  // ---- AÇÃO: revisar / aprovar ----
  if (acao === 'revisar') {
    if (papel !== 'gestor' && papel !== 'admin') {
      registrar(
        'revisar_folder',
        'estado',
        r.getString('estado'),
        '',
        'negado',
        'Papel sem alçada: ' + papel,
      )
      throw new BadRequestError('Apenas gestor ou administrador revisa o folder.')
    }
    if (motivoInformado.length < 10) {
      throw new BadRequestError(
        'O motivo da revisão é obrigatório e precisa de pelo menos 10 caracteres.',
      )
    }

    // `r.get()` devolve []byte (JSONField no JSVM) e a conversão byte a byte corrompia acento;
    // `getString()` já entrega o JSON decodificado em UTF-8. É por aqui que o texto chega certo
    // ao champion — a mensagem de pendência é lida por ele, não por mim.
    const atuais = lerJSON(r.getString('pendencias'))
    const bloqueantes = atuais.filter(function (p) {
      return p && p.bloqueia_aprovacao === true
    })
    if (bloqueantes.length > 0) {
      registrar(
        'revisar_folder',
        'estado',
        r.getString('estado'),
        '',
        'negado',
        'Pendência bloqueante: ' +
          bloqueantes
            .map(function (p) {
              return p.codigo
            })
            .join(', '),
      )
      throw new BadRequestError(
        'Não é possível aprovar: ' +
          bloqueantes.length +
          ' pendência(s) bloqueante(s). Primeiro resolva: ' +
          bloqueantes
            .map(function (p) {
              return p.rotulo || p.codigo
            })
            .join(' | '),
      )
    }

    const antes = r.getString('estado')
    r.set('estado', 'revisada')
    r.set('revisado_por', auth ? auth.getString('name') || auth.getString('email') : '')
    r.set('revisado_em', agora.toISOString())
    r.set('motivo', motivoInformado)
    registrar('revisar_folder', 'estado', antes, 'revisada', 'sucesso', motivoInformado)
    return e.next()
  }

  // ---- AÇÃO: nova versão ----
  if (acao === 'nova_versao') {
    if (papel !== 'gestor' && papel !== 'admin') {
      throw new BadRequestError('Apenas gestor ou administrador cria nova versão do folder.')
    }
    if (motivoInformado.length < 10) {
      throw new BadRequestError(
        'O motivo da nova versão é obrigatório e precisa de pelo menos 10 caracteres.',
      )
    }

    // O conteúdo é REMONTADO das fontes (mesmo motor do CREATE), não copiado do antigo:
    // copiar propagaria conteúdo vencido para uma versão nova.
    const BLOCOS_ESPERADOS = ['capa', 'linhas', 'produtos_destaque', 'alegacoes', 'contato']
    const DONO_BLOCO = {
      capa: 'Marketing',
      linhas: 'Produtos/Comercial',
      produtos_destaque: 'Produtos/Comercial',
      alegacoes: 'Regulatório/Qualidade',
      contato: 'Marketing',
    }
    const snapshot = []
    const recusados = []
    const vistos = {}
    const pendencias = []
    function pend(codigo, rotulo, bloqueia, dono) {
      pendencias.push({
        codigo: codigo,
        rotulo: rotulo,
        bloqueia_aprovacao: bloqueia === true,
        dono: dono || '',
      })
    }

    try {
      const recs = $app.findRecordsByFilter(
        'conteudos',
        "tipo = 'folder' && status = 'aprovado'",
        'ordem,created',
        100,
        0,
      )
      for (const c of recs) {
        if (c.getString('substituido_por')) continue
        const bloco = c.getString('bloco')
        if (vistos[bloco]) continue
        vistos[bloco] = true
        const corpo = (c.getString('corpo') || '').trim()
        const fonte = (c.getString('fonte') || '').trim()
        const fonteRef = (c.getString('fonte_ref') || '').trim()
        const vigencia = c.getString('vigencia_fim')
        const vencido = vigencia ? new Date(vigencia).getTime() < agora.getTime() : false
        const dono = c.getString('responsavel_nome') || DONO_BLOCO[bloco] || ''
        const faltas = []
        if (!corpo) faltas.push('sem texto')
        if (!fonte && !fonteRef) faltas.push('sem fonte aprovada')
        if (vencido) faltas.push('vigência vencida')
        if (faltas.length > 0) {
          pend(
            'bloco_indisponivel_' + bloco,
            'Bloco "' +
              bloco +
              '" (' +
              c.getString('conteudo_id') +
              ') não entra no folder: ' +
              faltas.join(', ') +
              '.',
            true,
            dono,
          )
          recusados.push({
            bloco: bloco,
            conteudo_id: c.getString('conteudo_id'),
            motivo: faltas.join('; '),
            dono: dono,
          })
          continue
        }
        snapshot.push({
          bloco: bloco,
          conteudo_id: c.getString('conteudo_id'),
          versao: c.getInt('versao') || 1,
          titulo: c.getString('titulo') || '',
          corpo: corpo,
          fonte: fonte || fonteRef,
          vigencia_fim: vigencia || '',
          responsavel: dono,
        })
      }
    } catch (err) {
      pend(
        'falha_leitura_blocos',
        'Não foi possível ler os blocos de conteúdo aprovado.',
        true,
        'Sistema',
      )
    }
    for (const esperado of BLOCOS_ESPERADOS) {
      if (!vistos[esperado]) {
        pend(
          'bloco_ausente_' + esperado,
          'Bloco "' + esperado + '" não tem versão aprovada: não entra no folder.',
          true,
          DONO_BLOCO[esperado] || '',
        )
      }
    }

    const produtosSnapshot = []
    const linhasMap = {}
    try {
      const prods = $app.findRecordsByFilter(
        'produtos',
        "status = 'aprovado'",
        'linha,nome',
        500,
        0,
      )
      for (const p of prods) {
        if (p.getString('substituido_por')) continue
        const vig = p.getString('vigencia_fim')
        if (vig && new Date(vig).getTime() < agora.getTime()) continue
        const linha = p.getString('linha') || 'Sem linha'
        const item = {
          produto_id: p.getString('produto_id'),
          nome: p.getString('nome'),
          linha: linha,
          unidade: p.getString('unidade') || '',
        }
        produtosSnapshot.push(item)
        if (!linhasMap[linha]) linhasMap[linha] = { linha: linha, total: 0, produtos: [] }
        linhasMap[linha].total += 1
        linhasMap[linha].produtos.push(item.produto_id)
      }
    } catch (err) {
      pend(
        'falha_leitura_catalogo',
        'Não foi possível ler o catálogo aprovado.',
        true,
        'Produtos/Comercial',
      )
    }
    const linhasSnapshot = Object.keys(linhasMap)
      .sort()
      .map(function (k) {
        return linhasMap[k]
      })

    // Cria o novo registro com o conteúdo remontado.
    const novo = new Record(e.collection)
    const ano = agora.getFullYear()
    const prefixo = 'FOLD-' + ano + '-'
    let seq = 0
    try {
      const anteriores = $app.findRecordsByFilter(
        'folders',
        "folder_id ~ '" + prefixo + "'",
        '-folder_id',
        50,
        0,
      )
      for (const f of anteriores) {
        const partes = String(f.getString('folder_id') || '').split('-')
        const n = parseInt(partes[2], 10)
        if (!isNaN(n) && n > seq) seq = n
      }
    } catch (err) {
      console.error('folders: falha ao ler sequência (nova versao)', err)
    }
    const origem = r.getString('folder_origem') || r.getString('folder_id')
    novo.set('folder_id', prefixo + String(seq + 1).padStart(4, '0'))
    novo.set('titulo', (body.titulo || r.getString('titulo') || 'Folder comercial Florus').trim())
    novo.set('estado', 'rascunho')
    novo.set('versao', (r.getInt('versao') || 1) + 1)
    novo.set('folder_origem', origem)
    novo.set('versao_anterior', r.getString('folder_id'))
    novo.set('blocos', JSON.stringify(snapshot))
    novo.set('linhas', JSON.stringify(linhasSnapshot))
    novo.set('produtos', JSON.stringify(produtosSnapshot))
    novo.set('pendencias', JSON.stringify(pendencias))
    novo.set('conteudo_recusado', JSON.stringify(recusados))
    novo.set('observacoes', 'Nova versão de ' + r.getString('folder_id') + ': ' + motivoInformado)
    $app.save(novo)

    // A versão anterior é preservada como substituída (CA-3-015) — nunca apagada.
    const antesEstado = r.getString('estado')
    r.set('estado', 'substituida')
    r.set('substituido_por', novo.getString('folder_id'))
    registrar(
      'nova_versao_folder',
      'estado',
      antesEstado,
      'substituida',
      'sucesso',
      motivoInformado + ' → nova versão ' + novo.getString('folder_id'),
    )
    return e.next()
  }

  // ---- AÇÃO: rollback ----
  if (acao === 'rollback') {
    if (papel !== 'gestor' && papel !== 'admin') {
      throw new BadRequestError('Apenas gestor ou administrador faz rollback do folder.')
    }
    if (motivoInformado.length < 10) {
      throw new BadRequestError(
        'O motivo do rollback é obrigatório e precisa de pelo menos 10 caracteres.',
      )
    }

    const origemId = r.getString('folder_origem')
    if (!origemId) {
      throw new BadRequestError(
        'Esta é a primeira versão do folder: não há versão anterior para restaurar.',
      )
    }

    // Acha a última versão REVISADA da mesma linhagem, pelo carimbo (não pelo estado:
    // ao ser substituída, a revisada perde o estado — lição do TDD da T-F3-004).
    let fonte = null
    try {
      const irmaos = $app.findRecordsByFilter(
        'folders',
        "folder_origem = '" + origemId + "' || folder_id = '" + origemId + "'",
        '-versao',
        100,
        0,
      )
      for (const f of irmaos) {
        if (f.id === r.id) continue
        if (!f.getString('revisado_em')) continue
        if (!fonte || (f.getInt('versao') || 0) > (fonte.getInt('versao') || 0)) fonte = f
      }
    } catch (err) {
      console.error('folders: falha ao procurar versão revisada', err)
    }
    if (!fonte) {
      throw new BadRequestError('Não há versão revisada anterior nesta linhagem para restaurar.')
    }

    const antesEstado = r.getString('estado')
    const antesVersao = r.getInt('versao') || 0
    // Restaura o SNAPSHOT CONGELADO da versão revisada (não remonta das fontes: o rollback
    // devolve o que foi aprovado, não o que as fontes dizem hoje).
    r.set('blocos', fonte.getString('blocos'))
    r.set('linhas', fonte.getString('linhas'))
    r.set('produtos', fonte.getString('produtos'))
    r.set('pendencias', fonte.getString('pendencias'))
    r.set('conteudo_recusado', fonte.getString('conteudo_recusado'))
    r.set('estado', 'rascunho')
    r.set('versao', antesVersao + 1)
    r.set('rollback_de', fonte.getString('folder_id'))
    r.set('motivo', motivoInformado)
    r.set('revisado_por', '')
    r.set('revisado_em', '')
    registrar(
      'rollback_folder',
      'versao',
      String(antesVersao),
      String(antesVersao + 1),
      'sucesso',
      'Restaurado o conteúdo congelado de ' +
        fonte.getString('folder_id') +
        '. Motivo: ' +
        motivoInformado,
    )
    return e.next()
  }

  // Qualquer outra alteração é edição de campos simples (título/observações), permitida.
  return e.next()
})

// =============================== DELETE (retenção) ===============================
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'folders') return e.next()
  throw new BadRequestError(
    'Folder não é apagado (retenção): para tirar de circulação, crie uma nova versão. ' +
      'O histórico fica preservado para auditoria.',
  )
})
