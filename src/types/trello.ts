/* Types for Trello Pipeline and Cards without changing PocketBase schema */

export type EstadoPedido =
  | 'rascunho'
  | 'pendente'
  | 'revisao_necessaria'
  | 'pronto_para_atendimento'

export type PrioridadePedido = 'baixa' | 'normal' | 'alta' | 'urgente'

export interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
}

export interface CondicoesMeta {
  order?: number
  descricao?: string
  checklist?: Array<{ id: string; texto: string; concluido: boolean }>
  cor?: string
  customListId?: string
  [key: string]: unknown
}

export interface PedidoTrello {
  id: string
  pedido_id: string
  intencao?: string
  empresa?: string
  contato?: string
  prazo?: string
  produto?: string
  sku?: string
  volumetria?: string
  quantidade?: number | null
  orcamento?: number | null
  decisor?: string
  origem?: string
  estado: EstadoPedido
  vendedor_id: string
  created: string
  updated: string
  razao_social?: string
  nome_fantasia?: string
  cnpj?: string
  inscricao_estadual?: string
  contato_nome?: string
  contato_cargo?: string
  contato_celular?: string
  contato_email?: string
  endereco_rua?: string
  endereco_numero?: string
  endereco_complemento?: string
  endereco_bairro?: string
  endereco_cidade?: string
  endereco_estado?: string
  site?: string
  redes_sociais?: string
  eh_decisor?: 'sim' | 'nao'
  decisor_nome?: string
  produtos?: ItemProduto[]
  equipe?: string
  responsavel_id?: string
  responsavel_nome?: string
  prioridade?: PrioridadePedido
  proxima_acao?: string
  data_sla?: string
  integracao_status?: 'nao_enviado' | 'pendente' | 'sincronizado' | 'erro'
  integracao_external_id?: string
  tags?: string[]
  condicoes?: CondicoesMeta
  eventos_integracao?: unknown
  nome_projeto?: string
  substituido_por?: string
  pedido_origem?: string
  versao?: number
  // Correção de integridade (18/11/2026): pedidos de teste/ensaio e duplicatas de
  // número ficam ARQUIVADOS — fora das telas operacionais, histórico intacto.
  arquivado?: boolean
  motivo_arquivamento?: string
  // T-F1-006 (CA-1-011): motivo da redistribuição/escalonamento — só transporte
  // para o PATCH; o hook extrai do body e NÃO grava no registro.
  motivo_ultima_acao?: string
}

export interface TrelloColuna {
  id: string
  titulo: string
  corBadge?: string
  estado?: EstadoPedido
}

export const COLUNAS_PADRAO: TrelloColuna[] = [
  { id: 'rascunho', titulo: 'Rascunho', estado: 'rascunho' },
  { id: 'pendente', titulo: 'Pendente', estado: 'pendente' },
  { id: 'revisao_necessaria', titulo: 'Revisão Necessária', estado: 'revisao_necessaria' },
  {
    id: 'pronto_para_atendimento',
    titulo: 'Pronto p/ Atendimento',
    estado: 'pronto_para_atendimento',
  },
]

export const CORES_PRIORIDADE: Record<
  PrioridadePedido,
  { label: string; bg: string; text: string; dot: string }
> = {
  baixa: {
    label: 'Baixa',
    bg: 'bg-emerald-100 dark:bg-emerald-950/40',
    text: 'text-emerald-800 dark:text-emerald-300',
    dot: 'bg-emerald-500',
  },
  normal: {
    label: 'Normal',
    bg: 'bg-blue-100 dark:bg-blue-950/40',
    text: 'text-blue-800 dark:text-blue-300',
    dot: 'bg-blue-500',
  },
  alta: {
    label: 'Alta',
    bg: 'bg-amber-100 dark:bg-amber-950/40',
    text: 'text-amber-800 dark:text-amber-300',
    dot: 'bg-amber-500',
  },
  urgente: {
    label: 'Urgente',
    bg: 'bg-rose-100 dark:bg-rose-950/40',
    text: 'text-rose-800 dark:text-rose-300',
    dot: 'bg-rose-500',
  },
}

export const TAG_CORES = [
  { nome: 'Verde', bg: 'bg-emerald-600', text: 'text-white' },
  { nome: 'Amarelo', bg: 'bg-amber-500', text: 'text-white' },
  { nome: 'Laranja', bg: 'bg-orange-500', text: 'text-white' },
  { nome: 'Vermelho', bg: 'bg-rose-600', text: 'text-white' },
  { nome: 'Roxo', bg: 'bg-purple-600', text: 'text-white' },
  { nome: 'Azul', bg: 'bg-blue-600', text: 'text-white' },
  { nome: 'Ciano', bg: 'bg-cyan-600', text: 'text-white' },
]
