// 0043_amostra_nao_bloqueia_proposta.js
// T-F3-008 — CORREÇÃO DE ORDEM (champion, 25/11/2026)
//
// A REGRA, nas palavras dele:
//   "a proposta comercial não precisa ter os dados de lote e validade das amostras. O objetivo
//    da proposta comercial é apenas dar para o cliente a clareza do valor do projeto... Só
//    depois que o cliente analisa a proposta comercial e aprova os valores é que as amostras
//    são geradas e enviadas para o cliente. E só depois que o cliente testa a amostra e fica
//    satisfeito com ela é que ele aprova a proposta comercial e inicia a produção."
//
// O QUE ESTAVA ERRADO (defeito meu):
//   `montagem_proposta.js` criava `amostras_nao_registradas` e `amostras_incompletas` com
//   `bloqueia_envio: true`. Isso colocava essas pendências em `pendencias_envio`, e tanto o
//   hook (`acao === 'revisar'`) quanto a tela bloqueavam "Marcar como revisada". Efeito prático:
//   a proposta 2026-0077 ficava presa em rascunho esperando lote e validade — dado que só
//   nasce na produção, DEPOIS do aceite. Era a ordem do processo ao contrário.
//
// O QUE ESTA MIGRATION FAZ:
//   Nos registros que já existem, as três pendências de amostra deixam de bloquear: continuam
//   listadas como lembrete do aceite (dono correto), e saem de `pendencias_envio`.
//   Nada é apagado; o conteúdo do documento (campo `amostras`) não é tocado.
//
// ESCOPO: só as três pendências de amostra. Qualquer outro bloqueio (condições fora do padrão,
// serviço sem regra, linha incompleta) continua bloqueando — a correção é de ORDEM, não um
// afrouxamento geral.

const CODIGOS_AMOSTRA = [
  'amostras_nao_registradas',
  'amostras_incompletas',
  'amostras_sem_aprovacao',
]

// Rótulos reescritos: dizem o MOMENTO em que o dado nasce, para a tela não sugerir que falta
// algo para emitir a proposta.
const ROTULO = {
  amostras_nao_registradas:
    'Amostras a registrar no aceite — depois de o cliente aprovar os valores e testar a amostra, o ID, a descrição, o lote e a validade de cada uma entram nesta tabela. Este registro não impede enviar a proposta.',
  amostras_incompletas:
    'Amostras sem lote/validade ainda — normal nesta etapa: o lote nasce na produção, depois do aceite. Complete quando a amostra for enviada.',
  amostras_sem_aprovacao:
    'Amostra(s) ainda sem aprovação do cliente — ele indica no retorno assinado quais aprovou, depois de testar. Não impede enviar a proposta.',
}

migrate(
  (app) => {
    let propostas = []
    try {
      propostas = app.findRecordsByFilter('propostas', "id != ''", 'created', 5000, 0)
    } catch (err) {
      console.error('0043: falha ao ler propostas', err)
      propostas = []
    }

    let corrigidas = 0

    for (const r of propostas) {
      let pendencias = []
      try {
        pendencias = JSON.parse(r.getString('pendencias') || '[]')
      } catch (err) {
        pendencias = []
      }
      if (!Array.isArray(pendencias) || pendencias.length === 0) continue

      let mudou = false
      const novas = []
      for (const p of pendencias) {
        if (!p || typeof p !== 'object') continue
        const cod = String(p.codigo || '')
        if (CODIGOS_AMOSTRA.indexOf(cod) < 0) {
          novas.push(p)
          continue
        }
        // Mantém a informação, tira o bloqueio e corrige o dono/momento.
        novas.push({
          codigo: cod,
          rotulo: ROTULO[cod] || String(p.rotulo || ''),
          bloqueia_envio: false,
          dono: 'Vendedor (amostras, no aceite)',
        })
        if (p.bloqueia_envio === true) mudou = true
      }

      // Recalcula a lista que o hook e a tela leem como bloqueio.
      let envio = []
      try {
        envio = JSON.parse(r.getString('pendencias_envio') || '[]')
      } catch (err) {
        envio = []
      }
      const envioNovo = []
      for (const cod of envio) {
        if (CODIGOS_AMOSTRA.indexOf(String(cod)) < 0) envioNovo.push(cod)
      }
      if (envioNovo.length !== envio.length) mudou = true

      if (!mudou) {
        // Mesmo sem bloqueio, o rótulo antigo ("Complete as amostras — o cliente precisa dos
        // quatro dados para aprovar") continua mentindo sobre a ordem: reescreve.
        const textoAtual = JSON.stringify(pendencias)
        const textoNovo = JSON.stringify(novas)
        if (textoAtual === textoNovo) continue
      }

      r.set('pendencias', JSON.stringify(novas))
      r.set('pendencias_envio', JSON.stringify(envioNovo))
      app.save(r)
      corrigidas++
    }

    console.log('0043: propostas corrigidas = ' + corrigidas + ' de ' + propostas.length)
  },
  (app) => {
    // Volta ao estado anterior: as três pendências de amostra voltam a bloquear. O texto
    // original ("Complete as amostras…") não é recuperável palavra por palavra, então a
    // reversão restaura o comportamento, não a redação.
    let propostas = []
    try {
      propostas = app.findRecordsByFilter('propostas', "id != ''", 'created', 5000, 0)
    } catch (err) {
      propostas = []
    }
    for (const r of propostas) {
      let pendencias = []
      try {
        pendencias = JSON.parse(r.getString('pendencias') || '[]')
      } catch (err) {
        continue
      }
      if (!Array.isArray(pendencias) || pendencias.length === 0) continue
      const envio = []
      let mudou = false
      for (const p of pendencias) {
        if (!p || typeof p !== 'object') continue
        const cod = String(p.codigo || '')
        if (cod === 'amostras_nao_registradas' || cod === 'amostras_incompletas') {
          p.bloqueia_envio = true
          envio.push(cod)
          mudou = true
        }
      }
      if (!mudou) continue
      r.set('pendencias', JSON.stringify(pendencias))
      r.set('pendencias_envio', JSON.stringify(envio))
      app.save(r)
    }
  },
)
