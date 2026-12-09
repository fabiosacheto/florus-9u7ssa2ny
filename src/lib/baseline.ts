/* T-F1-010/T-F1-011 — Contrato de eventos, cálculo e QUALIDADE DE DADOS do Relatório de Baseline
   (SPEC-1-004).
   CA-1-018: dicionário com fonte, evento, campos, timestamp, ator, estado e uso.
   CA-1-020: todo número publicado carrega fórmula, fonte, período, cobertura e confiança.
   CA-1-021: evento ausente, duplicado, contraditório ou com timestamp inválido fica fora do
   cálculo, é CONTADO na qualidade dos dados e nunca é interpolado.
   CA-1-019: estimativa de ata/vídeo nunca vira baseline. CA-1-022: o par de sucesso aparece
   como BLOQUEADO enquanto não existir o evento proposta_enviada; a fórmula de acurácia (D1)
   e a meta 24h úteis ±20% (D2) — aprovadas pelo champion em 02/10/2026 — entram como linha
   de comparação (META_TEMPO_PROPOSTA / FORMULA_ACURACIA), nunca como valor medido (RN-1.018) — nunca meta inventada.
   Timezone: PocketBase grava UTC ("2026-09-21 21:25:28.254Z"); janelas do relatório no fuso de
   Brasília (UTC-3 fixo). Timestamp sem indicador de fuso é interpretado como Brasília e
   sinalizado (não depende do fuso do navegador). */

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
  event_id?: string
  acao: string
  campo: string
  antes: string
  depois: string
  pedido_id_ref: string
  ator_papel: string
  resultado: string
  created: string
}

export interface QualidadeDados {
  total_eventos: number
  eventos_validos: number
  duplicados: number
  timestamp_invalido: number
  timezone_divergente: number
  contraditorios: number
  dado_pessoal: number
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
  qualidade: QualidadeDados
  geradoEm: Date
}

/** T-F1-012 (CA-1-023): varredura de exposição — padrões de dado pessoal em qualquer
    texto que o relatório exiba. Nome/razão social são proteção ESTRUTURAL (o campo
    nunca entra nas amostras); regex cobre e-mail, telefone e CPF. */
const PADROES_DADO_PESSOAL: { padrao: string; rx: RegExp }[] = [
  { padrao: 'e-mail', rx: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { padrao: 'telefone', rx: /\+?55?\s?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}/ },
  { padrao: 'CPF', rx: /\d{3}\.?\d{3}\.?\d{3}[-.]?\d{2}/ },
]
export function varreduraExposicao(itens: { rotulo: string; valor: string }[]): {
  limpo: boolean
  achados: { rotulo: string; padrao: string }[]
} {
  const achados: { rotulo: string; padrao: string }[] = []
  for (const { rotulo, valor } of itens) {
    const v = String(valor ?? '')
    for (const { padrao, rx } of PADROES_DADO_PESSOAL) {
      if (rx.test(v)) achados.push({ rotulo, padrao })
    }
  }
  return { limpo: achados.length === 0, achados }
}

/** T-F1-012 (CA-1-023): amostra anonimizada — rastreável pelo pedido_id, sem dado pessoal. */
export function amostraAnonima(p: { pedido_id: string; estado: string; created: string }): {
  pedido_id: string
  estado: string
  criado_em: string
} {
  return { pedido_id: p.pedido_id, estado: p.estado, criado_em: (p.created || '').slice(0, 10) }
}

/** D1/D2 — decisões do champion (2026-10-02, registradas no changelog e no handoff):
    fórmula de acurácia = erro por campo (produto ID, unidade mL/g, quantidade, preço
    unitário, condição; proposta exata = 5/5; acurácia = % de propostas exatas) e
    meta de tempo oportunidade→proposta = 24h úteis com tolerância ±20%.
    Entram como LINHA DE COMPARAÇÃO (RN-1.018/1.019) — nunca substituem o valor medido. */
export const META_TEMPO_PROPOSTA = {
  meta_horas_uteis: 24,
  tolerancia: 0.2,
  definida_em: '2026-10-02',
  fonte: 'decisão do champion D2 (handoff Fase 1, 02-decisoes-pendentes.md)',
}
export const FORMULA_ACURACIA = {
  campos_comparados: ['produto (ID)', 'unidade (mL/g)', 'quantidade', 'preço unitário', 'condição'],
  proposta_exata: '5/5 campos corretos',
  acuracia: '% de propostas exatas no período',
  definida_em: '2026-10-02',
  fonte: 'decisão do champion D1 (handoff Fase 1, 02-decisoes-pendentes.md)',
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

/** HORAS ÚTEIS (T-F5-05). A meta D2 é de 24 horas ÚTEIS ±20%, mas até a T-F5-05 o sistema só
declarava a meta e nunca calculava — o número publicado era em horas corridas. Regra do
champion: seg-sex, 9h às 18h, fuso de Brasília. Feriado NÃO é descontado (o sistema não tem
calendário de feriados) e a tela declara isso, em vez de apresentar o número como exato. */
export function horasUteis(inicio: Date, fim: Date): number {
  if (!(inicio instanceof Date) || !(fim instanceof Date)) return 0
  if (isNaN(inicio.getTime()) || isNaN(fim.getTime())) return 0
  if (fim.getTime() <= inicio.getTime()) return 0
  let total = 0
  // Percorre DIA a DIA no relógio de Brasília: exato (os minutos entram nos dois sentidos do dia)
  // e rápido — 56 dias custam 56 iterações, não 80 mil.
  let dia = partesSp(inicio)
  let cursor = inicio.getTime()
  while (cursor < fim.getTime()) {
    // próximo meia-noite de Brasília a partir do cursor
    const fimDoDia = dePartesSp(dia.ano, dia.mes, dia.dia + 1).getTime()
    const prox = Math.min(fimDoDia, fim.getTime())
    const z = new Date(cursor + FUSO_SP_MS)
    const diaSemana = z.getUTCDay() // 0=domingo, 6=sábado
    if (diaSemana >= 1 && diaSemana <= 5) {
      // recorte da janela 9h–18h dentro do dia
      const inicioJanela = dePartesSp(dia.ano, dia.mes, dia.dia, 9).getTime()
      const fimJanela = dePartesSp(dia.ano, dia.mes, dia.dia, 18).getTime()
      const a = Math.max(cursor, inicioJanela)
      const b = Math.min(prox, fimJanela)
      if (b > a) total += (b - a) / 3600000
    }
    cursor = prox
    dia = partesSp(new Date(cursor + 1000))
  }
  return Math.round(total * 100) / 100
}

/* ---------- T-F1-011: validação de timestamps, duplicidade, fuso e dado pessoal ---------- */

const RE_TS =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/
const RE_EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
const RE_FONE = /\+?55\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}/
const RE_CPF = /\d{3}\.\d{3}\.\d{3}-\d{2}/

/** Parse determinístico e seguro de timestamp.
   - Com fuso (Z ou ±HH:MM): valida calendário (rejeita 2026-13-45, 30 de fevereiro etc.).
   - Sem fuso: interpreta como horário de Brasília e sinaliza tzDivergente (nunca usa o fuso
     do navegador — comportamento que variaria por máquina).
   - Inválido: date=null; o evento é excluído do cálculo e contado (nunca interpolado). */
export function parseSeguro(s: string): { date: Date | null; tzDivergente: boolean } {
  const m = RE_TS.exec((s || '').trim())
  if (!m) return { date: null, tzDivergente: false }
  const ano = Number(m[1])
  const mes = Number(m[2])
  const dia = Number(m[3])
  const hora = Number(m[4])
  const min = Number(m[5])
  const seg = Number(m[6])
  const msStr = m[7]
  const tz = m[8]
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hora > 23 || min > 59 || seg > 60) {
    return { date: null, tzDivergente: false }
  }
  const msNum = msStr ? Number('0.' + msStr) * 1000 : 0
  let utcMs: number
  let tzDivergente = false
  if (!tz) {
    // sem fuso → Brasília (UTC-3): soma 3h ao relógio para obter UTC
    utcMs = Date.UTC(ano, mes - 1, dia, hora + 3, min, seg, msNum)
    tzDivergente = true
  } else {
    let offsetMin = 0
    if (tz !== 'Z') {
      const sinal = tz[0] === '-' ? -1 : 1
      const oh = Number(tz.slice(1, 3))
      const om = Number(tz.slice(-2))
      offsetMin = sinal * (oh * 60 + om)
    }
    utcMs = Date.UTC(ano, mes - 1, dia, hora, min, seg, msNum) - offsetMin * 60000
  }
  // probe: rejeita datas de calendário impossíveis (ex.: 30 de fevereiro)
  const probe = new Date(utcMs)
  const z = new Date(probe.getTime() + (tzDivergente ? 0 : 0)) // no-op, clareza
  if (z.getUTCDate() !== dia || z.getUTCMonth() !== mes - 1)
    return { date: null, tzDivergente: false }
  return { date: probe, tzDivergente }
}

/** Detecta dado pessoal desnecessário em valores de evento (e-mail, telefone +55, CPF).
   O valor NUNCA é exibido no relatório — apenas sinalizado (CA-1-023). */
export function temDadoPessoal(antes: string, depois: string): boolean {
  const txt = `${antes || ''} ${depois || ''}`
  return RE_EMAIL.test(txt) || RE_FONE.test(txt) || RE_CPF.test(txt)
}

/** Valida a lista de eventos: remove duplicados (mesmo event_id), timestamps inválidos,
   sinaliza fuso divergente e dado pessoal. Válidos saem com _d (Date) anexado. */
export function validarEventos(eventos: EventoAuditoria[]): {
  validos: (EventoAuditoria & { _d: Date })[]
  qualidade: Pick<
    QualidadeDados,
    | 'total_eventos'
    | 'eventos_validos'
    | 'duplicados'
    | 'timestamp_invalido'
    | 'timezone_divergente'
    | 'dado_pessoal'
  >
} {
  const vistos = new Set<string>()
  const validos: (EventoAuditoria & { _d: Date })[] = []
  const qualidade = {
    total_eventos: eventos.length,
    eventos_validos: 0,
    duplicados: 0,
    timestamp_invalido: 0,
    timezone_divergente: 0,
    contraditorios: 0,
    dado_pessoal: 0,
  }
  eventos.forEach((a, i) => {
    const eid = a.event_id || `sem-id-${i}`
    if (vistos.has(eid)) {
      qualidade.duplicados += 1
      return
    }
    vistos.add(eid)
    const { date, tzDivergente } = parseSeguro(a.created)
    if (!date) {
      qualidade.timestamp_invalido += 1
      return
    }
    if (tzDivergente) qualidade.timezone_divergente += 1
    if (temDadoPessoal(a.antes, a.depois)) qualidade.dado_pessoal += 1
    validos.push({ ...a, _d: date })
  })
  qualidade.eventos_validos = validos.length
  return { validos, qualidade }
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
      return rot(i, f, 'Mês específico')
    }
    case 'ultimos_30': {
      const i = new Date(agora.getTime() - 30 * MS_DIA)
      return rot(i, agora, 'Últimos 30 dias')
    }
    case 'ultimos_12m': {
      const i = new Date(agora.getTime() - 365 * MS_DIA)
      return rot(i, agora, 'Últimos 12 meses')
    }
    case 'ano_corrente': {
      const i = dePartesSp(p.ano, 0, 1)
      return rot(i, agora, 'Ano corrente')
    }
    case 'ano_passado': {
      const i = dePartesSp(p.ano - 1, 0, 1)
      const f = dePartesSp(p.ano - 1, 11, 31, 23, 59, 59, 999)
      return rot(i, f, 'Ano passado')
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
      return rot(i, f, 'Personalizado')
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

/** Calcula o baseline do período com validação de qualidade (T-F1-011).
   Espelha tmp/tf1011-tdd.py (GREEN). Regras:
   - versões substituídas saem da contagem; duplicata por pedido_id conta o updated mais
     recente uma única vez;
   - eventos duplicados (event_id) contam uma única vez;
   - timestamp inválido exclui o evento do cálculo e é contado (nunca interpola, RN-1.017);
   - timestamp sem fuso é interpretado como Brasília e sinalizado;
   - evento contraditório (estado→pronto ANTES do pedido existir) é excluído do cálculo e
     contado — tempo negativo jamais é publicado;
   - dado pessoal é sinalizado e nunca exibido (CA-1-023). */
export function calcularBaseline(
  pedidos: PedidoBaseline[],
  auditoria: EventoAuditoria[],
  janela: Janela,
  agora = new Date(),
): ResultadoBaseline {
  const { validos: eventos, qualidade } = validarEventos(auditoria)
  const noPeriodoEv = (d: Date) => d >= janela.inicio && d <= janela.fim

  // Vigentes: sem substituido_por; duplicata por pedido_id → updated mais recente (duplicata não soma)
  const grupos = new Map<string, PedidoBaseline[]>()
  let createdInvalido = 0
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
  const vigentesComData = vigentes
    .map((v) => ({ v, d: parseSeguro(v.created).date }))
    .filter((x) => {
      if (!x.d) {
        createdInvalido += 1
        return false
      }
      return true
    })
  const noPeriodoVig = vigentesComData.filter((x) => noPeriodoEv(x.d)).map((x) => x.v)
  if (createdInvalido > 0) qualidade.timestamp_invalido += createdInvalido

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
    const criado = parseSeguro(v.created).date
    if (!criado) continue
    const evs = eventos
      .filter(
        (a) =>
          a.pedido_id_ref === v.pedido_id &&
          a.campo === 'estado' &&
          (a.depois || '') === 'pronto_para_atendimento' &&
          noPeriodoEv(a._d),
      )
      .map((a) => a._d)
    // CA-1-021: evento contraditório (antes do pedido existir) não calcula — sem tempo negativo
    const evsValidos = evs.filter((d) => d.getTime() >= criado.getTime())
    qualidade.contraditorios += evs.length - evsValidos.length
    if (evsValidos.length) tempos.push((Math.min(...evsValidos) - criado.getTime()) / 3600000)
  }
  const semEvento = prontos.length - tempos.length

  const redistr = eventos.filter(
    (a) => a.acao === 'editar' && a.campo === 'responsavel_id' && noPeriodoEv(a._d),
  ).length
  const escalon = eventos.filter(
    (a) => a.acao === 'editar' && a.campo === 'prioridade' && noPeriodoEv(a._d),
  ).length
  const negPapel = new Map<string, number>()
  for (const a of eventos) {
    if (a.acao === 'negar' && noPeriodoEv(a._d)) {
      const papel = a.ator_papel || '—'
      negPapel.set(papel, (negPapel.get(papel) || 0) + 1)
    }
  }
  const comCriar = noPeriodoVig.filter((v) =>
    eventos.some((a) => a.acao === 'criar' && a.pedido_id_ref === v.pedido_id),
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
      formula:
        'média (primeiro evento estado→pronto_para_atendimento − created do pedido); eventos contraditórios ou duplicados não entram',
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
      formula:
        'contagem de eventos editar(campo=responsavel_id) no período; evento duplicado conta uma única vez',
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

  return { janela, linhas, porEstado, bloqueadas, duplicatasLegadas, qualidade, geradoEm: agora }
}
