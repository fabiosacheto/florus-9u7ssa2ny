// pocketbase/hooks/followup_historico.js
// T-F4-002 — HISTÓRICO DA OPORTUNIDADE (GET /followup-historico?followup=<id>).
//
// POR QUE UMA ROTA PRÓPRIA: a Trilha (`auditoria`) é legível só por gestor/admin — é o que a
// mantém íntegra. Mas o VENDEDOR DONO precisa ver o histórico do próprio trabalho: quantas
// vezes adiou, quem encerrou, o que foi escrito. Esta rota confere a posse e devolve só os
// eventos daquela oportunidade — sem abrir a Trilha inteira para o vendedor.
//
// DEFEITO QUE ELA CORRIGE (achado pelo champion em 26/11): a tela filtrava a Trilha pelo
// PEDIDO e mandava o filtro já codificado, que o SDK codificava de novo → 400 → e o erro era
// engolido num catch vazio, aparecendo como "Nenhum evento registrado ainda". Três erros meus:
// filtro pela chave errada, codificação dupla e erro escondido. Aqui: filtro por
// `followup_id_ref`, codificação única (o router recebe o valor já decodificado) e falha
// devolve erro EXPLÍCITO, nunca lista vazia.
//
// UM HOOK POR ARQUIVO.

routerAdd('GET', '/followup-historico', (e) => {
  const auth = e.auth
  const papel = auth ? auth.get('role') || '' : ''
  if (!papel) return e.json(401, { error: 'Faça login para ver o histórico.' })
  const veTudo = papel === 'gestor' || papel === 'admin'

  function qget(nome) {
    try {
      const v = e.request.url.query().get(nome)
      return v === null || v === undefined ? '' : String(v)
    } catch (_) {
      return ''
    }
  }
  const alvo = qget('followup')
  if (!alvo) return e.json(400, { error: 'Informe a oportunidade cujo histórico você quer ver.' })

  // a oportunidade: por id do registro OU pelo número FU-####
  let f = null
  try {
    f = $app.findRecordById('followups', alvo)
  } catch (_) {
    try {
      f = $app.findFirstRecordByData('followups', 'followup_id', alvo)
    } catch (_) {
      f = null
    }
  }
  if (!f) return e.json(404, { error: 'Oportunidade não encontrada: ' + alvo })

  // posse: vendedor só o histórico das suas
  if (!veTudo && f.getString('vendedor_id') !== auth.id) {
    return e.json(403, {
      error: 'Você só pode ver o histórico das suas próprias oportunidades.',
    })
  }

  let eventos = []
  try {
    eventos = $app.findRecordsByFilter('auditoria', 'followup_id_ref = {:f}', '-created', 200, 0, {
      f: f.id,
    })
  } catch (err) {
    // nunca devolver lista vazia escondendo falha — o champion precisa saber que falhou
    return e.json(500, {
      error: 'Não foi possível ler o histórico desta oportunidade.',
      detalhe: String(err),
    })
  }

  const itens = eventos.map(function (ev) {
    return {
      id: ev.id,
      event_id: ev.getString('event_id') || '',
      created: String(ev.getString('created') || ''),
      acao: ev.getString('acao') || '',
      campo: ev.getString('campo') || '',
      antes: ev.getString('antes') || '',
      depois: ev.getString('depois') || '',
      motivo: ev.getString('motivo') || '',
      ator_nome: ev.getString('ator_nome') || '',
      ator_papel: ev.getString('ator_papel') || '',
      resultado: ev.getString('resultado') || '',
    }
  })

  // separa o que é histórico de verdade do que foi NEGADO (tentativa sem permissão ou sem
  // motivo): os negados ficam visíveis, mas marcados — quem lê precisa saber a diferença.
  const permitidos = itens.filter(function (i) {
    return i.resultado !== 'negado'
  })
  const negados = itens.filter(function (i) {
    return i.resultado === 'negado'
  })

  return e.json(200, {
    followup_id: f.getString('followup_id'),
    record_id: f.id,
    cliente_nome: f.getString('cliente_nome') || '',
    estado: f.getString('estado') || '',
    adiamentos: f.getInt('adiamentos') || 0,
    total: permitidos.length,
    tentativas_negadas: negados.length,
    itens: permitidos,
    negados: negados,
  })
})
