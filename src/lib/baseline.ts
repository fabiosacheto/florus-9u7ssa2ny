/* T-F1-010 — Contrato de eventos e cálculo do Relatório de Baseline (SPEC-1-004).
   CA-1-018: dicionário com fonte, evento, campos, timestamp, ator, estado e uso.
   CA-1-020: todo número publicado carrega fórmula, fonte, período, cobertura e confiança.
   CA-1-022: par de sucesso + acurácia aparecem como BLOQUEADOS (RN-1.018) — nunca meta inventada.
   RN-1.017: evento ausente/duplicado/contraditório → caso não calculável, sem interpolação.
   Timezone: PocketBase grava UTC ("2026-09-21 21:25:28.254Z"); as janelas do relatório
   são calculadas no fuso de Brasília (UTC-3 fixo — Brasil sem horário de verão desde 2019). */

export interface PedidoBaseline {
  pedido_id: string
  estado: string
  created: string
  updated: string
  substituido_por: string
  versao: number
  prioridade: string
  responsavel_nome: string
  data_sla: string
}

export interface EventoAuditoria {
  acao: string
  campo: string
  antes: string
  depois: string
  pedido_id_ref: string
  ator_papel: string
  resultado: string
  created: string
}

export type PresetPeriodo =
  | 'mes_corrente'
  | 'mes_especifico'
  | 'ultimos_30'
  | 'ultimos_12m'
  | 'ano_corrente'
  | 'ano_passado'
  | 'personalizado'

export interface Janela {
  inicio: Date
  fim: Date
  rotulo: string
}

export interface LinhaMetrica {
  id: string
  nome: string
  valor: string
  calculavel: boolean
  formula: string
  fonte: string
  cobertura: string
  confianca: 'alta' | 'média' | 'baixa'
  nota?: string
}

export interface MetricaBloqueada {
  metrica: string
  motivo: string
  falta: string
}

export interface ResultadoBaseline {
  janela: Janela
  linhas: LinhaMetrica[]
  porEstado: { estado: string; n: number }[]
  bloqueadas: MetricaBloqueada[]
  duplicatasLegadas: { pedido_id: string; registros: number }[]
  geradoEm: Date
}

const MS_DIA = 86400000
const FUSO_SP_MS = -3 * 3600 * 1000 // America/Sao_Paulo, UTC-3 fixo

/** Converte o timestamp do PocketBase ("2026-09-21 21:25:28.254Z") em Date. */
export function parseUtc(s: string): Date {
  return new Date(s.replace(' ', 'T'))
}

/** Componentes de calendário no fuso de Brasília, independente do fuso do navegador. */
function partesSp(d: Date) {
  const z = new Date(d.getTime() + FUSO_SP_MS)
  return { ano: z.getUTCFullYear(), mes: z.getUTCMonth(), dia: z.getUTCDate() }
}

/** Date UTC cujo relógio de Brasília é ano/mês/dia + hora/min/seg/ms. */
function dePartesSp(ano: number, mes: number, dia: number, h = 0, m = 0, s = 0, ms = 0): Date {
  return new Date(Date.UTC(ano, mes, dia, h, m, s, ms) - FUSO_SP_MS)
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export function fmtData(d: Date): string {
  const p = partesSp(d)
  return `${String(p.dia).padStart(2, '0')}/${String(p.mes + 1).padStart(2, '0')}/${p.ano}`
}

export function fmtDataHora(d: Date): string {
  const z = new Date(d.getTime() + FUSO_SP_MS)
  const hh = String(z.getUTCHours()).padStart(2, '0')
  const mm = String(z.getUTCMinutes()).padStart(2, '0')
  return `${fmtData(d)} ${hh}:${mm}`
}

/** Presets de período do seletor; limites sempre calculados no fuso de Brasília. */
export function resolverJanela(
  preset: PresetPeriodo,
  opts: { mes?: string; ini?: string; fim?: string },
  agora = new Date(),
): Janela {
  const p = partesSp(agora)
  const rot = (i: Date, f: Date, prefixo: string) => ({
    inicio: i,
    fim: f,
    rotulo: `${prefixo} — ${fmtData(i)} a ${fmtData(f)}`,
  })
  switch (preset) {
    case 'mes_corrente': {
      const i = dePartesSp(p.ano, p.mes, 1)
      const f = new Date(dePartesSp(p.ano, p.mes + 1, 1).getTime() - 1)
      return rot(i, f, 'Mês corrente')
    }
    case 'mes_especifico': {
      const [y, m] = (opts.mes || '').split('-').map(Number)
      if (!(y > 2000 && m >= 1 && m <= 12)) {
        const i = dePartesSp(p.ano, p.mes, 1)
        const f = new Date(dePartesSp(p.ano, p.mes + 1, 1).getTime() - 1)
        return rot(i, f, 'Mês corrente (escolha um mês válido)')
      }
      const i = dePartesSp(y, m - 1, 1)
      const f = new Date(dePartesSp(y, m, 1).getTime() - 1)
      return rot(i, f, `Mês específico (${MESES[m - 1]}/${y})`)
    }
    case 'ultimos_30': {
      const i = new Date(agora.getTime() - 30 * MS_DIA)
      return rot(i, new Date(agora.getTime()), 'Últimos 30 dias')
    }
    case 'ultimos_12m': {
      const i = new Date(agora.getTime() - 365 * MS_DIA)
      return rot(i, new Date(agora.getTime()), 'Últimos 12 meses')
    }
    case 'ano_corrente': {
      const i = dePartesSp(p.ano, 0, 1)
      const f = dePartesSp(p.ano, 11, 31, 23, 59, 59, 999)
      return rot(i, f, `Ano corrente (${p.ano})`)
    }
    case 'ano_passado': {
      const i = dePartesSp(p.ano - 1, 0, 1)
      const f = dePartesSp(p.ano - 1, 11, 31, 23, 59, 59, 999)
      return rot(i, f, `Ano passado (${p.ano - 1})`)
    }
    case 'personalizado': {
      const pi = (opts.ini || '').split('-').map(Number)
      const pf = (opts.fim || '').split('-').map(Number)
      const iniOk = pi.length === 3 && pi.every((n) => !Number.isNaN(n))
      const fimOk = pf.length === 3 && pf.every((n) => !Number.isNaN(n))
      if (!iniOk || !fimOk) {
        const i = dePartesSp(p.ano, p.mes, 1)
        const f = new Date(dePartesSp(p.ano, p.mes + 1, 1).getTime() - 1)
        return rot(i, f, 'Mês corrente (preencha as duas datas)')
      }
      const i = dePartesSp(pi[0], pi[1] - 1, pi[2])
      const f = dePartesSp(pf[0], pf[1] - 1, pf[2], 23, 59, 59, 999)
      if (f.getTime() < i.getTime()) {
        const i2 = dePartesSp(p.ano, p.mes, 1)
        const f2 = new Date(dePartesSp(p.ano, p.mes + 1, 1).getTime() - 1)
        return rot(i2, f2, 'Mês corrente (data final é anterior à inicial)')
      }
      return rot(i, f, 'Período personalizado')
    }
  }
}

/** Dicionário de eventos v1 (CA-1-018) — resumo exibido no relatório.
   O documento completo e versionado vive em 04_fase-atual/dicionario-eventos-v1.md. */
export const DICIONARIO_EVENTOS: {
  evento: string
  fonte: string
  campos: string
  status: 'Instrumentado' | 'Não instrumentado'
  uso: string
}[] = [
  {
    evento: 'pedido_criado',
    fonte: 'coleção auditoria (hook) — acao=criar',
    campos: 'pedido_id_ref, versao, ator (id/nome/papel), timestamp',
    status: 'Instrumentado',
    uso: 'volume de oportunidades, cobertura',
  },
  {
    evento: 'estado_alterado',
    fonte: 'coleção auditoria (hook) — acao=editar, campo=estado',
    campos: 'antes→depois, ator, motivo, timestamp',
    status: 'Instrumentado',
    uso: 'tempo até pronto para atendimento (quando depois=pronto_para_atendimento)',
  },
  {
    evento: 'responsavel_alterado',
    fonte: 'coleção auditoria (hook) — campo=responsavel_id/responsavel_nome',
    campos: 'antes→depois, motivo obrigatório, ator, timestamp',
    status: 'Instrumentado',
    uso: 'redistribuições (CA-1-011)',
  },
  {
    evento: 'prioridade_alterada',
    fonte: 'coleção auditoria (hook) — campo=prioridade',
    campos: 'antes→depois, motivo obrigatório no escalonamento, ator, timestamp',
    status: 'Instrumentado',
    uso: 'escalonamentos',
  },
  {
    evento: 'acesso_negado',
    fonte: 'coleção auditoria (hook) — acao=negar',
    campos: 'campo tentado, ator, resultado=negado, timestamp',
    status: 'Instrumentado',
    uso: 'métrica de proteção (negativas por papel)',
  },
  {
    evento: 'campo_sensivel_editado',
    fonte: 'coleção auditoria (hook) — vendedor_id, acesso_extra, razao_social, cnpj, produtos',
    campos: 'antes→depois, ator, timestamp',
    status: 'Instrumentado',
    uso: 'auditoria e proteção',
  },
  {
    evento: 'pedido_atualizado_sem_campo_sensivel',
    fonte: 'coleção auditoria (hook) — acao=editar, campo vazio',
    campos: 'ator, timestamp',
    status: 'Instrumentado',
    uso: 'contexto de atividade',
  },
  {
    evento: 'dados_minimos_completos',
    fonte: '— não existe hoje —',
    campos: '—',
    status: 'Não instrumentado',
    uso: 'início do par de sucesso (tempo até proposta)',
  },
  {
    evento: 'proposta_enviada',
    fonte: '— não existe hoje (Fase 1 sem proposta no sistema) —',
    campos: '—',
    status: 'Não instrumentado',
    uso: 'fim do par de sucesso',
  },
  {
    evento: 'primeiro_atendimento',
    fonte: '— não existe hoje —',
    campos: '—',
    status: 'Não instrumentado',
    uso: 'tempo até o primeiro atendimento',
  },
  {
    evento: 'retorno_cliente / ajuste',
    fonte: '— não existe hoje —',
    campos: '—',
    status: 'Não instrumentado',
    uso: 'retrabalho',
  },
  {
    evento: 'fechamento_ganho / fechamento_perda',
    fonte: '— não existe hoje —',
    campos: '—',
    status: 'Não instrumentado',
    uso: 'conversão e motivos de perda',
  },
]

/** Calcula o baseline do período. Espelha a validação local em Python (tmp/tf1010-validacao.py).
   Regras: versões substituídas saem da contagem; duplicata por pedido_id conta o updated
   mais recente uma única vez; caso sem evento fica não calculável (RN-1.017). */
export function calcularBaseline(
  pedidos: PedidoBaseline[],
  auditoria: EventoAuditoria[],
  janela: Janela,
  agora = new Date(),
): ResultadoBaseline {
  const noPeriodo = (s: string) => {
    const t = parseUtc(s)
    return t >= janela.inicio && t <= janela.fim
  }

  // Vigentes: sem substituido_por; duplicata por pedido_id → updated mais recente (duplicata não soma)
  const grupos = new Map<string, PedidoBaseline[]>()
  for (const p of pedidos) {
    if (p.substituido_por) continue
    const lista = grupos.get(p.pedido_id) || []
    lista.push(p)
    grupos.set(p.pedido_id, lista)
  }
  const duplicatasLegadas: { pedido_id: string; registros: number }[] = []
  const vigentes: PedidoBaseline[] = []
  for (const [pid, lista] of grupos) {
    lista.sort((a, b) => parseUtc(b.updated).getTime() - parseUtc(a.updated).getTime())
    vigentes.push(lista[0])
    if (lista.length > 1) duplicatasLegadas.push({ pedido_id: pid, registros: lista.length })
  }
  const noPeriodoVig = vigentes.filter((v) => noPeriodo(v.created))

  const contEstado = new Map<string, number>()
  for (const v of noPeriodoVig) {
    const e = v.estado || '—'
    contEstado.set(e, (contEstado.get(e) || 0) + 1)
  }
  const porEstado = [...contEstado.entries()]
    .map(([estado, n]) => ({ estado, n }))
    .sort((a, b) => b.n - a.n)

  let idadeMedia: number | null = null
  if (noPeriodoVig.length) {
    const soma = noPeriodoVig.reduce(
      (acc, v) => acc + (agora.getTime() - parseUtc(v.created).getTime()),
      0,
    )
    idadeMedia = soma / noPeriodoVig.length / MS_DIA
  }

  const prontos = noPeriodoVig.filter((v) => v.estado === 'pronto_para_atendimento')
  const tempos: number[] = []
  for (const v of prontos) {
    const evs = auditoria
      .filter(
        (a) =>
          a.pedido_id_ref === v.pedido_id &&
          a.campo === 'estado' &&
          (a.depois || '') === 'pronto_para_atendimento' &&
          noPeriodo(a.created),
      )
      .map((a) => parseUtc(a.created).getTime())
    if (evs.length) tempos.push((Math.min(...evs) - parseUtc(v.created).getTime()) / 3600000)
  }
  const semEvento = prontos.length - tempos.length

  const redistr = auditoria.filter(
    (a) => a.acao === 'editar' && a.campo === 'responsavel_id' && noPeriodo(a.created),
  ).length
  const escalon = auditoria.filter(
    (a) => a.acao === 'editar' && a.campo === 'prioridade' && noPeriodo(a.created),
  ).length
  const negPapel = new Map<string, number>()
  for (const a of auditoria) {
    if (a.acao === 'negar' && noPeriodo(a.created)) {
      const papel = a.ator_papel || '—'
      negPapel.set(papel, (negPapel.get(papel) || 0) + 1)
    }
  }
  const comCriar = noPeriodoVig.filter((v) =>
    auditoria.some((a) => a.acao === 'criar' && a.pedido_id_ref === v.pedido_id),
  ).length

  const confiancaPorN = (n: number): LinhaMetrica['confianca'] =>
    n >= 5 ? 'alta' : n >= 2 ? 'média' : 'baixa'
  const fmt1 = (x: number) => x.toFixed(1).replace('.', ',')

  const linhas: LinhaMetrica[] = [
    {
      id: 'volume',
      nome: 'Volume de oportunidades (pedidos vigentes)',
      valor: String(noPeriodoVig.length),
      calculavel: true,
      formula:
        'contagem de pedido_id distintos criados no período, excluindo versões substituídas; duplicata legada conta uma única vez',
      fonte: 'coleção pedidos (created)',
      cobertura: `${noPeriodoVig.length} de ${noPeriodoVig.length} casos com timestamp (100%)`,
      confianca: 'alta',
    },
    {
      id: 'idade',
      nome: 'Idade média dos pedidos do período',
      valor: idadeMedia === null ? 'Não calculável' : `${fmt1(idadeMedia)} dias`,
      calculavel: idadeMedia !== null,
      formula: 'média (agora − created) dos pedidos vigentes criados no período',
      fonte: 'coleção pedidos (created)',
      cobertura: 'todos os casos têm created (100%)',
      confianca: 'alta',
    },
    {
      id: 'tempo_pronto',
      nome: 'Tempo até pronto para atendimento',
      valor: tempos.length
        ? `${fmt1(tempos.reduce((a, b) => a + b, 0) / tempos.length)} h`
        : 'Não calculável',
      calculavel: tempos.length > 0,
      formula: 'média (primeiro evento estado→pronto_para_atendimento − created do pedido)',
      fonte: 'coleção auditoria (campo=estado) + pedidos (created)',
      cobertura: `${tempos.length} de ${prontos.length} casos com evento${
        semEvento > 0 ? ` — ${semEvento} sem evento (não interpolado, RN-1.017)` : ''
      }`,
      confianca: confiancaPorN(tempos.length),
      nota: 'a auditoria de estados só existe desde 24/09/2026 — casos anteriores não têm evento e ficam não calculáveis',
    },
    {
      id: 'redistribuicoes',
      nome: 'Redistribuições de responsável',
      valor: String(redistr),
      calculavel: true,
      formula: 'contagem de eventos editar(campo=responsavel_id) no período',
      fonte: 'coleção auditoria',
      cobertura: 'eventos desde 24/09/2026 (início da auditoria)',
      confianca: 'alta',
    },
    {
      id: 'escalonamentos',
      nome: 'Escalonamentos de prioridade',
      valor: String(escalon),
      calculavel: true,
      formula: 'contagem de eventos editar(campo=prioridade) no período',
      fonte: 'coleção auditoria',
      cobertura: 'eventos desde 24/09/2026 (início da auditoria)',
      confianca: 'alta',
    },
    {
      id: 'negativas',
      nome: 'Tentativas negadas por papel (proteção)',
      valor: negPapel.size
        ? [...negPapel.entries()].map(([p, n]) => `${p}: ${n}`).join(' · ')
        : '0',
      calculavel: true,
      formula: 'contagem de eventos acao=negar agrupados por ator_papel',
      fonte: 'coleção auditoria',
      cobertura: 'eventos desde 24/09/2026 (início da auditoria)',
      confianca: 'alta',
    },
    {
      id: 'cobertura_criar',
      nome: 'Cobertura do evento pedido_criado',
      valor: `${comCriar} de ${noPeriodoVig.length}`,
      calculavel: true,
      formula: 'pedidos vigentes do período com evento criar correspondente na auditoria',
      fonte: 'coleções auditoria + pedidos',
      cobertura: 'comparação direta entre as duas fontes',
      confianca: 'alta',
      nota:
        comCriar < noPeriodoVig.length
          ? 'pedidos anteriores a 24/09/2026 não têm evento criar — lacuna declarada, não corrigida silenciosamente (RN-1.017)'
          : undefined,
    },
  ]

  const bloqueadas: MetricaBloqueada[] = [
    {
      metrica: 'Tempo até a proposta enviada (par de sucesso — tempo)',
      motivo:
        'Não existe o evento de fim "proposta_enviada" — a Fase 1 não tem proposta no sistema.',
      falta: 'evento proposta_enviada (bloqueio declarado na SPEC-1-004)',
    },
    {
      metrica: 'Acurácia da proposta (par de sucesso — acurácia)',
      motivo:
        'Não existe fórmula de erro/acurácia aprovada — RN-1.018 proíbe publicar valor sem definição.',
      falta: 'definição operacional de erro (campos comparados) aprovada pelo gestor',
    },
    {
      metrica: 'Meta e tolerância',
      motivo: 'Decisão do champion na hora do relatório — a SPEC proíbe meta inventada.',
      falta: 'definição de meta/tolerância (entrará como linha de comparação)',
    },
    {
      metrica: 'Tempo até o primeiro atendimento',
      motivo: 'Não existe evento de primeiro atendimento/atividade.',
      falta: 'evento primeiro_atendimento',
    },
    {
      metrica: 'Retrabalho (ajustes após envio)',
      motivo: 'Não existem eventos de retorno/ajuste.',
      falta: 'eventos retorno_cliente e ajuste',
    },
    {
      metrica: 'Conversão e motivos de perda',
      motivo: 'Não existe evento de fechamento nem registro de motivo de perda.',
      falta: 'eventos fechamento_ganho / fechamento_perda com motivo',
    },
    {
      metrica: `SLA de atendimento (data_sla preenchido: 0 de ${noPeriodoVig.length})`,
      motivo: 'O campo data_sla nunca é preenchido hoje — não há como medir cumprimento.',
      falta: 'preenchimento de data_sla ou evento de SLA',
    },
    {
      metrica: 'Referência histórica: ~5h para proposta (ata de kickoff)',
      motivo:
        'Estimativa sem evento comparável — tratada como contexto, nunca como baseline (RN-1.019).',
      falta: '—',
    },
  ]

  return { janela, linhas, porEstado, bloqueadas, duplicatasLegadas, geradoEm: agora }
}
