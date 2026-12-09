// pocketbase/hooks/guardiao_qualidade.js
// T-F5-06 — GUARDIÃO DE QUALIDADE COMERCIAL E REGULATÓRIA (SPEC-5-002).
//
// DECISÃO DO CHAMPION (09/12/2026): **"pendência crítica bloqueia o envio e a lista vai para
// gestor e Regulatório."** Esta é a regra que este arquivo implementa — não um desenho meu.
//
// O QUE ELE É: uma LEITURA que aponta, antes do envio, o bloco de conteúdo que não pode ser
// verificado — sem versão aprovada, sem fonte declarada ou com vigência vencida. Só isso.
//
// O QUE ELE NÃO É (limite da SPEC, e é o limite que o champion pediu):
//   • não aprova, não corrige, não altera documento, não gera alegação;
//   • não envia, não negocia, não desqualifica, não fecha;
//   • não roda sozinho — não há rotina, agendamento, agente nem conector. É uma tela que alguém
//     abre, e uma verificação que acontece quando alguém tenta enviar.
//
// POR QUE ELE REAVALIA EM VEZ DE CONFIAR NO `pendencias_envio`: aquele campo foi gravado quando a
// proposta foi montada. Um bloco pode ter vencido DEPOIS disso. Confiar no carimbo antigo seria
// dizer "estava certo no dia em que montei" — e o que importa é o dia do envio.
//
// ACESSO: gestor, admin e a área Regulatório. As duas primeiras porque são quem responde pela
// proposta; a terceira porque foi para ela que o champion mandou a lista. Vendedor não abre a
// lista (ele tem a própria pendência na tela do documento).
//
// ATENÇÃO JSVM: toda a lógica INLINE nos callbacks — declaração de nível superior não é visível
// dentro deles (lição T-F1-007 / v0.0.92 / v0.0.146).

// =============================== LEITURA: a lista ===============================
routerAdd('GET', '/guardiao-qualidade', (e) => {
  const auth = e.auth
  if (!auth) return e.json(401, { error: 'Faça login para ver a verificação.' })
  const papel = auth.get('role') || ''
  const minhaArea = String(auth.get('areas') || '')
  const veTudo = papel === 'gestor' || papel === 'admin'
  const ehRegulatorio = minhaArea === 'regulatorio'
  if (!veTudo && !ehRegulatorio) {
    return e.json(403, {
      error:
        'A lista de verificação é do gestor e do Regulatório. Se você é o vendedor, a pendência do seu documento aparece na tela da proposta.',
    })
  }

  // ---- avaliação de UM bloco contra o conteúdo aprovado (inline por exigência do JSVM) ----
  // Devolve null quando está tudo verificável, ou o problema com o motivo.
  // Regra do champion: sem aprovação, sem fonte ou vencido = CRÍTICO.
  const avaliar = function (bloco, mapaConteudos) {
    const cid = String(bloco.conteudo_id || '')
    if (!cid) {
      return {
        codigo: 'bloco_sem_conteudo',
        rotulo: 'O bloco não aponta para nenhum conteúdo — não há o que verificar.',
        critico: true,
        dono: 'Marketing',
      }
    }
    const c = mapaConteudos[cid]
    // ATENÇÃO: registro do PocketBase NÃO tem propriedades — status/fonte_ref/vigencia_fim só
    // existem via getString. Ler `c.status` devolvia undefined e acusava TODO bloco como
    // "sem estado", inclusive os aprovados (defeito pego no primeiro teste da rota).
    if (!c) {
      // Não avaliado NÃO é aprovado: sem registro de conteúdo, a aprovação não pode ser provada.
      return {
        codigo: 'conteudo_nao_encontrado',
        rotulo:
          'Não há registro de conteúdo aprovado para ' +
          cid +
          ' — a aprovação não pode ser verificada.',
        critico: true,
        dono: 'Marketing',
      }
    }
    const status = String(c.getString('status') || '')
    if (status !== 'aprovado') {
      return {
        codigo: 'conteudo_nao_aprovado',
        rotulo:
          'O bloco "' +
          (bloco.bloco || cid) +
          '" usa ' +
          cid +
          ', que está em "' +
          (status || 'sem estado') +
          '" — só conteúdo aprovado pode ir ao cliente.',
        critico: true,
        dono: 'Marketing',
      }
    }
    if (!String(c.getString('fonte_ref') || '').trim()) {
      return {
        codigo: 'fonte_nao_declarada',
        rotulo:
          'O bloco "' +
          (bloco.bloco || cid) +
          '" está aprovado mas não diz ONDE o texto está na fonte — não há como conferir.',
        critico: true,
        dono: 'Marketing',
      }
    }
    const vig = String(c.getString('vigencia_fim') || '')
    if (vig && vig.slice(0, 10) < new Date().toISOString().slice(0, 10)) {
      return {
        codigo: 'conteudo_vencido',
        rotulo:
          'O bloco "' +
          (bloco.bloco || cid) +
          '" venceu em ' +
          vig.slice(0, 10) +
          ' — precisa de versão nova antes de ir ao cliente.',
        critico: true,
        dono: 'Marketing',
      }
    }
    return null
  }

  // ---- mapa de conteúdos: lido UMA vez, para a tela não fazer N consultas ----
  const mapa = {}
  try {
    const todos = $app.findRecordsByFilter('conteudos', "status = 'aprovado'", '', 2000, 0)
    for (const c of todos) mapa[c.getString('conteudo_id')] = c
  } catch (err) {
    // A FONTE CAIU: devolve erro, não uma lista vazia. "Sem pendência" por falha de leitura é o
    // pior resultado possível — diria que está tudo certo justamente quando não se sabe.
    return e.json(500, {
      error:
        'Não consegui ler a base de conteúdo aprovado. Sem ler a fonte, a verificação não pode dizer que está tudo certo.',
      detalhe: String(err),
    })
  }
  // Conteúdos NÃO aprovados também precisam existir no mapa, senão o status vira "não encontrado"
  // e o motivo dito ao gestor seria falso.
  try {
    const naoAprov = $app.findRecordsByFilter(
      'conteudos',
      "status != 'aprovado' && substituido_por = ''",
      '',
      2000,
      0,
    )
    for (const c of naoAprov) {
      if (!mapa[c.getString('conteudo_id')]) mapa[c.getString('conteudo_id')] = c
    }
  } catch (err) {
    console.error('guardiao: falha ao ler conteúdos não aprovados', err)
  }

  const documentos = []

  // ---------------- PROPOSTAS vivas ----------------
  let props = []
  try {
    props = $app.findRecordsByFilter('propostas', "substituido_por = ''", '-created', 500, 0)
  } catch (err) {
    return e.json(500, { error: 'Não consegui ler as propostas.', detalhe: String(err) })
  }
  for (const p of props) {
    const pid = p.getString('proposta_id')
    // pedido de demonstração fora do resultado real (regra que vale no sistema inteiro)
    const ensaio = /^(CICLO|PROVA|TESTE|T50|CP-F|DEMO|LIMPEZA)/.test(String(pid).toUpperCase())
    if (ensaio) continue
    let blocos = []
    try {
      blocos = JSON.parse(p.getString('blocos') || '[]')
    } catch (err) {
      blocos = []
    }
    if (!Array.isArray(blocos) || blocos.length === 0) {
      documentos.push({
        tipo: 'proposta',
        documento_id: pid,
        pedido_id: p.getString('pedido_id'),
        estado: p.getString('estado'),
        blocos_verificados: 0,
        problemas: [
          {
            codigo: 'sem_blocos',
            rotulo: 'A proposta não tem bloco de conteúdo nenhum — não há o que enviar.',
            critico: true,
            dono: 'Marketing',
          },
        ],
      })
      continue
    }
    const problemas = []
    for (const b of blocos) {
      const pr = avaliar(b, mapa)
      if (pr) {
        pr.bloco = b.bloco || ''
        pr.conteudo_id = b.conteudo_id || ''
        problemas.push(pr)
      }
    }
    documentos.push({
      tipo: 'proposta',
      documento_id: pid,
      pedido_id: p.getString('pedido_id'),
      estado: p.getString('estado'),
      blocos_verificados: blocos.length,
      problemas: problemas,
    })
  }

  // ---------------- FOLDERS vivos ----------------
  let folds = []
  try {
    folds = $app.findRecordsByFilter('folders', "substituido_por = ''", '-created', 500, 0)
  } catch (err) {
    return e.json(500, { error: 'Não consegui ler os folders.', detalhe: String(err) })
  }
  for (const f of folds) {
    const fid = f.getString('folder_id')
    if (/^(CICLO|PROVA|TESTE|T50|CP-F|DEMO|LIMPEZA)/.test(String(fid).toUpperCase())) continue
    let blocos = []
    try {
      blocos = JSON.parse(f.getString('blocos') || '[]')
    } catch (err) {
      blocos = []
    }
    const problemas = []
    if (!Array.isArray(blocos) || blocos.length === 0) {
      problemas.push({
        codigo: 'sem_blocos',
        rotulo: 'O folder não tem bloco de conteúdo aprovado — não há o que enviar.',
        critico: true,
        dono: 'Marketing',
      })
    } else {
      for (const b of blocos) {
        const pr = avaliar(b, mapa)
        if (pr) {
          pr.bloco = b.bloco || ''
          pr.conteudo_id = b.conteudo_id || ''
          problemas.push(pr)
        }
      }
    }
    documentos.push({
      tipo: 'folder',
      documento_id: fid,
      pedido_id: f.getString('pedido_id'),
      estado: f.getString('estado'),
      blocos_verificados: Array.isArray(blocos) ? blocos.length : 0,
      problemas: problemas,
    })
  }

  // ---- totais: a tela não recalcula, ela mostra o que o servidor contou ----
  let comProblema = 0
  let criticos = 0
  for (const d of documentos) {
    if (d.problemas.length > 0) comProblema++
    for (const pr of d.problemas) if (pr.critico) criticos++
  }

  return e.json(200, {
    lido_em: new Date().toISOString(),
    documentos: documentos,
    resumo: {
      documentos: documentos.length,
      com_problema: comProblema,
      sem_problema: documentos.length - comProblema,
      problemas_criticos: criticos,
    },
    regra:
      'Pendência crítica BLOQUEIA o envio (decisão do champion, 09/12/2026). A lista é do gestor e do Regulatório.',
    limite:
      'Verificação de leitura: aponta o que não pode ser comprovado. Não aprova, não corrige e não envia. Feriado e mudança de fonte depois da leitura não são detectados.',
    quem_ve: veTudo ? 'gestor/admin' : 'regulatorio',
  })
})
