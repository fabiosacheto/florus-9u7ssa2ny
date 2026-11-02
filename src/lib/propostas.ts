/* T-F3-003 — Proposta montada a partir do pedido, do catálogo e do conteúdo aprovado
   (SPEC-3-002, onda 3). Espelha as regras do hook montagem_proposta.js:
   - a proposta nasce SEMPRE `rascunho` e nunca envia antes da revisão (RN-3.005);
   - o documento é um SNAPSHOT congelado — mudar o catálogo depois não muda a proposta;
   - pendências são NOMEADAS e dizem se bloqueiam o envio (CA-3-010);
   - condições de pagamento: padrão 80% no aceite / 20% no término (decisão do champion
     29/10/2026); fora do padrão só vale com aprovação de um gestor, e ninguém aprova a
     própria alteração.
   Números e estados são SEMPRE do servidor — esta camada não calcula valor. */

export type EstadoProposta = 'rascunho' | 'revisada' | 'enviada' | 'substituida'

export interface PendenciaProposta {
  codigo: string
  rotulo: string
  bloqueia_envio: boolean
  dono: string
}

export interface LinhaProposta {
  item_id: string
  produto: string
  produto_id: string
  tamanho: number | null
  quantidade: number | null
  objetivo_custo: string
  referencia: string
  preco_kg: number | null
  unitario: number | null
  producao: number | null
  anvisa: number | null
  servicos_total: number | null
  servicos: { id: string; nome: string; valor_un: number | null; estado: string }[]
  total: number | null
  pendencias: string[]
}

export interface TotaisProposta {
  formulacao: number
  anvisa: number
  servicos: number
  total: number
}

export interface CondicoesProposta {
  aceite_pct: number
  termino_pct: number
  credito: number
  sinal_valor: number
  saldo_valor: number
  total: number
  padrao: { aceite_pct: number; termino_pct: number }
  descricao: string
}

/** Amostra aprovada pelo cliente — CONTEÚDO da proposta, não logística.
    Indicar quais amostras foram aprovadas é condição para a Florus aceitar (champion 30/10). */
export interface AmostraProposta {
  produto_id: string
  descricao: string
  lote: string
  validade: string
  aprovada: boolean
}

export interface BlocoProposta {
  conteudo_id: string
  bloco: string
  titulo: string
  versao: number
  corpo: string
  fonte: string
  vigencia_fim: string
  exige_assinatura: boolean
}

export interface Proposta {
  id?: string
  proposta_id: string
  pedido_id: string
  vendedor_id: string
  cliente_nome: string
  nome_projeto: string
  estado: EstadoProposta
  versao: number
  substituido_por: string
  /** T-F3-004 — número da proposta que iniciou a linhagem (vazio = é a primeira). */
  proposta_origem?: string
  /** T-F3-004 — número da proposta cujo conteúdo foi restaurado por rollback. */
  rollback_de?: string
  versao_anterior: string
  blocos: string | BlocoProposta[]
  produtos: string | LinhaProposta[]
  totais: string | TotaisProposta
  amostras: string | AmostraProposta[]
  investimento_id: string
  investimento_estado: string
  condicoes: string | CondicoesProposta
  condicoes_estado: 'padrao' | 'aguardando_aprovacao' | 'aprovada' | ''
  validade_dias: number
  data_proposta: string
  validade_ate: string
  pendencias: string | PendenciaProposta[]
  pendencias_envio: string | string[]
  revisado_por: string
  revisado_em: string
  fonte: string
  created?: string
  updated?: string
}

/** Padrão de condições decidido pelo champion em 29/10/2026. */
export const CONDICOES_PADRAO = { aceite_pct: 80, termino_pct: 20 }
export const VALIDADE_PADRAO_DIAS = 15

/** PocketBase entrega campo JSON ora como objeto, ora como texto — aceitar os dois.
    (Lição de 22/10: JSON.parse em objeto lança e derruba a tela em silêncio.) */
export function parseJson<T>(v: unknown, fallback: T): T {
  if (v && typeof v === 'object') return v as T
  try {
    return JSON.parse(String(v ?? '')) as T
  } catch {
    return fallback
  }
}

export function fmtBRL(v: number | null | undefined): string {
  if (v === null || v === undefined || isNaN(Number(v))) return '—'
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || isNaN(Number(v))) return '—'
  return Number(v).toLocaleString('pt-BR')
}

export function fmtData(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleDateString('pt-BR')
}

export const ROTULO_ESTADO: Record<EstadoProposta, string> = {
  rascunho: 'rascunho',
  revisada: 'pronta para envio',
  enviada: 'enviada',
  substituida: 'substituída',
}

/** Selo com cor semântica (lição 28/10: o --primary do tema é quase preto). */
export function corDoEstado(estado: EstadoProposta): string {
  if (estado === 'revisada') return 'border-transparent bg-emerald-600 text-white'
  if (estado === 'enviada') return 'border-transparent bg-sky-600 text-white'
  if (estado === 'substituida') return 'border-transparent bg-neutral-300 text-neutral-600'
  return 'border-transparent bg-neutral-200 text-neutral-700'
}

export function corDoCondicoes(estado: string): string {
  if (estado === 'padrao' || estado === 'aprovada')
    return 'border-emerald-300 bg-emerald-50 text-emerald-900'
  return 'border-amber-300 bg-amber-50 text-amber-900'
}

export function rotuloCondicoes(estado: string): string {
  if (estado === 'padrao') return 'Condições padrão Florus (80% / 20%)'
  if (estado === 'aprovada') return 'Condições alteradas — aprovadas por gestor'
  if (estado === 'aguardando_aprovacao')
    return 'Condições alteradas — aguardando aprovação de gestor'
  return 'Condições não definidas'
}

/** Linha de pendência legível (o servidor manda código + rótulo humano). */
export function pendenciaLegivel(p: PendenciaProposta | string): {
  rotulo: string
  dono: string
  bloqueia: boolean
} {
  if (typeof p === 'string') return { rotulo: p, dono: '', bloqueia: false }
  return { rotulo: p.rotulo || p.codigo, dono: p.dono || '', bloqueia: !!p.bloqueia_envio }
}

/** T-F3-004 — "Nova versão exige motivo" (mín. 10) é regra do servidor; aqui só o rótulo. */
export const MOTIVO_MINIMO = 10

/** A proposta pode originar outra versão? (rascunho ou revisada; nunca uma já substituída) */
export function podeGerarVersao(p: Proposta | null): boolean {
  if (!p) return false
  if (p.substituido_por) return false
  return p.estado === 'rascunho' || p.estado === 'revisada'
}

/** Texto da linhagem, para a pessoa ver de onde a versão veio sem abrir o histórico. */
export function linhagemTexto(p: Proposta): string {
  if (p.rollback_de) return `Restauração da ${p.rollback_de}`
  if (p.versao_anterior) return `Nova versão da ${p.versao_anterior}`
  return ''
}

/** Bloco obrigatório da proposta — sem ele o envio não acontece. */
export const BLOCOS_OBRIGATORIOS = [
  'capa',
  'escopo',
  'investimento',
  'condicoes',
  'proximos_passos',
]

/** Seções de ALERTA ao cliente (as "células em verde" da proposta original). */
export function ehSecaoDeAlerta(titulo: string): boolean {
  const t = (titulo || '').toUpperCase()
  return (
    t.indexOf('ATENÇÃO') >= 0 ||
    t.indexOf('ATENCAO') >= 0 ||
    t.indexOf('DESISTÊNCIA') >= 0 ||
    t.indexOf('DESISTENCIA') >= 0 ||
    t.indexOf('PRAZO DE ENTREGA') >= 0 ||
    t.indexOf('PAGAMENTO') >= 0 ||
    t.indexOf('NÃO ESTÁ INCLUÍDO') >= 0 ||
    t.indexOf('NAO ESTA INCLUIDO') >= 0 ||
    t.indexOf('TOTAIS') >= 0
  )
}
