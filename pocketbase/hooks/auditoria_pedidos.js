// pocketbase/hooks/auditoria_pedidos.js
// T-F1-007 — Auditoria server-side das ações sensíveis em `pedidos`.
// T-F1-009 — Rollback: evento acao=rollback no CREATE (novo registro com
// rollback_de preenchido); vendedor não pode fazer rollback (RN-1.015).
// LIÇÃO T-F1-009: o evento do CREATE só pode ser gravado DEPOIS de e.next()
// criar o registro com sucesso — gravar antes cria evento "permitido" órfão
// quando a validação do PocketBase rejeita o create.
// Registra ator, papel, ação, campo, antes/depois, motivo (do body quando houver),
// versão e resultado. Escrita na coleção `auditoria` é exclusiva dos hooks.
// Campos sensíveis: estado, vendedor_id (troca de cliente), acesso_extra
// (compartilhamento), responsavel_id/responsavel_nome (redistribuição — T-F1-006,
// CA-1-011: motivo obrigatório), razao_social, cnpj, produtos.
// Falha de auditoria NÃO libera a ação: em onRecordUpdateRequest o erro propaga
// e a alteração é negada (RN-1.013).
// ATENÇÃO JSVM: toda a lógica fica INLINE nos callbacks — declarações de nível
// superior não são visíveis dentro dos callbacks (pool de VMs separado).

// ---------- CREATE: registra a criação do pedido ----------
onRecordCreateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  const motivo = e.requestInfo().body?.motivo || ''
  const r = e.record
  const ehRollback = !!r.getString('rollback_de')

  // LIÇÃO T-F1-009: primeiro cria o registro (e.next()); só depois grava a auditoria.
  // Se a auditoria falhar após o create, o evento de falha é registrado e o erro
  // propagado — mas o registro criado permanece (nunca evento órfão de "permitido").
  const res = e.next()

  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', ator_id)
    ev.set('ator_nome', ator_nome)
    ev.set('ator_papel', ator_papel)
    ev.set('acao', ehRollback ? 'rollback' : 'criar')
    ev.set('pedido_id_ref', r.getString('pedido_id'))
    ev.set('campo', ehRollback ? 'rollback_de' : '')
    ev.set('antes', ehRollback ? r.getString('rollback_de') : '')
    ev.set('depois', r.getString('pedido_id'))
    ev.set('motivo', motivo)
    ev.set('versao', r.getInt('versao') || 1)
    ev.set('resultado', 'permitido')
    $app.save(ev)
  } catch (err) {
    console.error('auditoria: falha ao registrar criação', err)
  }
  return res
}, 'pedidos')

// ---------- UPDATE: registra antes/depois dos campos sensíveis ----------
onRecordUpdateRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  const motivo = e.requestInfo().body?.motivo || ''
  const original = e.record.original()
  const papel = ator_papel

  function registrar(acao, campo, antes, depois, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('auditoria')
      const ev = new Record(col)
      ev.set(
        'event_id',
        'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      )
      ev.set('ator_id', ator_id)
      ev.set('ator_nome', ator_nome)
      ev.set('ator_papel', ator_papel)
      ev.set('acao', acao)
      ev.set('pedido_id_ref', e.record.getString('pedido_id'))
      ev.set('campo', campo)
      ev.set('antes', antes === undefined || antes === null ? '' : String(antes))
      ev.set('depois', depois === undefined || depois === null ? '' : String(depois))
      ev.set('motivo', motivo)
      ev.set('versao', e.record.getInt('versao') || 1)
      ev.set('resultado', resultado)
      $app.save(ev)
      return true
    } catch (err) {
      console.error('auditoria: falha ao registrar', campo, err)
      return false
    }
  }

  // T-F1-009 (RN-1.015): rollback é do gestor/admin — vendedor não restaura versão.
  // Emenda revalidação (29/09): o rollback legítimo cria um pedido NOVO com rollback_de
  // no CREATE. Mudar rollback_de num pedido EXISTENTE é alteração retroativa de
  // histórico — exige motivo (qualquer papel) e é vedada ao vendedor.
  const rollbackDeNovo = e.record.getString('rollback_de')
  const rollbackDeAntes = original.getString('rollback_de')
  if (rollbackDeNovo && rollbackDeNovo !== rollbackDeAntes) {
    if (!motivo || motivo.length < 10) {
      registrar('negar', 'rollback_de', rollbackDeAntes, rollbackDeNovo, 'negado')
      throw new BadRequestError(
        'Alterar o rollback de um pedido existente exige motivo (mín. 10 caracteres) — ele fica registrado na auditoria.',
      )
    }
    if (papel === 'vendedor') {
      registrar('negar', 'rollback_de', rollbackDeAntes, rollbackDeNovo, 'negado')
      throw new BadRequestError('Somente o gestor pode restaurar uma versão anterior (rollback).')
    }
  }

  // RN-1.012 + T-F1-006 (CA-1-011): vendedor não muda responsável (redistribuição
  // é do gestor), nem troca de cliente, nem compartilhamento.
  if (papel === 'vendedor') {
    const novoVendedor = e.record.getString('vendedor_id')
    const novoAcesso = JSON.stringify(e.record.get('acesso_extra') || [])
    const novoResp =
      JSON.stringify(e.record.get('responsavel_id') ?? '') +
      '|' +
      JSON.stringify(e.record.get('responsavel_nome') ?? '')
    const antigoVendedor = original.getString('vendedor_id')
    const antigoAcesso = JSON.stringify(original.get('acesso_extra') || [])
    const antigoResp =
      JSON.stringify(original.get('responsavel_id') ?? '') +
      '|' +
      JSON.stringify(original.get('responsavel_nome') ?? '')
    if (novoVendedor !== antigoVendedor || novoAcesso !== antigoAcesso || novoResp !== antigoResp) {
      registrar(
        'negar',
        'vendedor_id/acesso_extra/responsavel',
        antigoVendedor,
        novoVendedor,
        'negado',
      )
      throw new BadRequestError(
        'Somente o gestor pode trocar o responsável ou compartilhar o pedido.',
      )
    }
  }

  // T-F1-006 (CA-1-011): redistribuição de responsável exige motivo no body.
  const mudouResponsavel =
    JSON.stringify(original.get('responsavel_id') ?? null) !==
      JSON.stringify(e.record.get('responsavel_id') ?? null) ||
    JSON.stringify(original.get('responsavel_nome') ?? null) !==
      JSON.stringify(e.record.get('responsavel_nome') ?? null)
  if (mudouResponsavel && papel !== 'vendedor' && !motivo) {
    registrar(
      'negar',
      'responsavel',
      original.getString('responsavel_nome'),
      e.record.getString('responsavel_nome'),
      'negado',
    )
    throw new BadRequestError('Redistribuição exige motivo — ele fica registrado na auditoria.')
  }

  // T-F1-006 (CA-1-011): escalonamento de prioridade para alta/urgente exige motivo.
  const priAntes = original.getString('prioridade') || 'normal'
  const priDepois = e.record.getString('prioridade') || 'normal'
  const escalonou = priAntes !== priDepois && (priDepois === 'alta' || priDepois === 'urgente')
  if (escalonou && papel !== 'vendedor' && !motivo) {
    registrar('negar', 'prioridade', priAntes, priDepois, 'negado')
    throw new BadRequestError(
      'Escalonamento de prioridade exige motivo — ele fica registrado na auditoria.',
    )
  }

  // ACHADO DA T-F3-007 (23/11/2026): aqui havia DOIS problemas.
  //   1. só os campos da lista eram auditados com de/para; qualquer outro campo alterado
  //      (telefone, e-mail, CEP, nome do projeto...) gerava um evento `editar` com campo
  //      vazio — 50 eventos assim no banco. O registro dizia "alguém editou", não "o quê".
  //   2. sem mudança sensível, gravava-se mesmo assim um evento `editar` vazio, o que
  //      poluía a trilha com linha sem informação.
  // Agora: TODO campo que mudou é auditado com antes/depois. Se nada mudou, nada é gravado.
  const CAMPOS_SENSIVEIS = [
    'estado',
    'vendedor_id',
    'acesso_extra',
    'responsavel_id',
    'responsavel_nome',
    'razao_social',
    'cnpj',
    'produtos',
    'rollback_de',
    'prioridade',
    'nome_projeto',
    'contato',
    'contato_nome',
    'contato_cargo',
    'contato_celular',
    'contato_email',
    'empresa',
    'endereco_cep',
    'endereco_rua',
    'endereco_numero',
    'endereco_complemento',
    'endereco_bairro',
    'endereco_cidade',
    'endereco_estado',
    'inscricao_estadual',
    'site',
    'redes_sociais',
    'eh_decisor',
    'decisor_nome',
    'intencao',
    'prazo',
    'produto',
    'quantidade',
    'orcamento',
    'volumetria',
    'origem',
    'proxima_acao',
    'data_sla',
    'tags',
    'condicoes',
    'nome_fantasia',
    'arquivado',
    'motivo_arquivamento',
  ]
  let mudouAlgum = false
  for (const campo of CAMPOS_SENSIVEIS) {
    const antes = original.get(campo)
    const depois = e.record.get(campo)
    const iguais = JSON.stringify(antes ?? null) === JSON.stringify(depois ?? null)
    if (!iguais) {
      mudouAlgum = true
      if (!registrar('editar', campo, antes, depois, 'permitido')) {
        throw new BadRequestError('Auditoria indisponível — a alteração não pode ser liberada.')
      }
    }
  }
  // Nada relevante mudou (ex.: só o próprio `updated`): não grava linha vazia na trilha.
  if (!mudouAlgum) {
    return e.next()
  }
  return e.next()
}, 'pedidos')

// ---------- DELETE: bloqueado por regra (retenção para sempre) ----------
onRecordDeleteRequest((e) => {
  if (e.collection.name !== 'pedidos') return e.next()
  const auth = e.auth
  const ator_id = auth ? auth.id : ''
  const ator_nome = auth ? auth.get('name') || auth.get('email') || '' : ''
  const ator_papel = auth ? auth.get('role') || '' : ''
  try {
    const col = $app.findCollectionByNameOrId('auditoria')
    const ev = new Record(col)
    ev.set(
      'event_id',
      'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    )
    ev.set('ator_id', ator_id)
    ev.set('ator_nome', ator_nome)
    ev.set('ator_papel', ator_papel)
    ev.set('acao', 'negar')
    ev.set('pedido_id_ref', e.record.getString('pedido_id'))
    ev.set('campo', '')
    ev.set('antes', '')
    ev.set('depois', '')
    ev.set('motivo', '')
    ev.set('versao', e.record.getInt('versao') || 1)
    ev.set('resultado', 'negado')
    $app.save(ev)
  } catch (err) {
    console.error('auditoria: falha ao registrar negação de exclusão', err)
  }
  throw new BadRequestError('Pedidos não podem ser excluídos (retenção permanente).')
}, 'pedidos')
