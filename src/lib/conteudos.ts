/* T-F3-001 — Conteúdo aprovado da proposta e do folder (SPEC-3-001).
   Espelha a regra do hook validacao_conteudos.js: pendências nomeadas decidem o status
   (RN-3.001/3.002); vendedor vê SOMENTE bloco aprovado e sem pendência (padrão RN-2.002);
   duplicidade tipo+bloco bloqueada e substituição com trilha (RN-3.003);
   exclusão nunca — substituição preserva o histórico (RN-3.004).
   Decisões do champion (2026-10-28): 6 blocos de proposta, 5 de folder, gestor/admin
   aprova todos, três fontes por bloco, vigência padrão 31/12/2026. */

export type TipoConteudo = 'proposta' | 'folder'
export type StatusConteudo = 'rascunho' | 'pendente_aprovacao' | 'aprovado' | 'substituido'

export interface Conteudo {
  id?: string
  conteudo_id: string
  tipo: TipoConteudo
  bloco: string
  titulo: string
  corpo: string
  fonte: string
  vigencia_fim: string
  status: StatusConteudo
  pendencias: string[]
  versao: number
  substituido_por: string
  versao_anterior: string
  ordem: number
  responsavel_id: string
  responsavel_nome: string
  created?: string
  updated?: string
}

/** Estrutura aprovada pelo champion em 2026-10-28 (ordem de exibição e no documento). */
export const BLOCOS_PROPOSTA: { bloco: string; titulo: string }[] = [
  { bloco: 'capa', titulo: 'Capa' },
  { bloco: 'entendimento', titulo: 'Entendimento da necessidade' },
  { bloco: 'escopo', titulo: 'Escopo do projeto' },
  { bloco: 'investimento', titulo: 'Investimento e composição de custos' },
  { bloco: 'condicoes', titulo: 'Condições comerciais e validade' },
  { bloco: 'proximos_passos', titulo: 'Próximos passos' },
  // T-F3-002 (autorizado pelo champion 29/10): a proposta passa a explicar o que existe
  // DENTRO do produto e o que ele faz — matérias-primas e procedimentos de uso.
  { bloco: 'materias_primas', titulo: 'Matérias-primas e o que fazem' },
  { bloco: 'procedimentos', titulo: 'Procedimentos de uso' },
]

export const BLOCOS_FOLDER: { bloco: string; titulo: string }[] = [
  { bloco: 'capa', titulo: 'Capa / identidade Florus' },
  { bloco: 'linhas', titulo: 'Linhas de produto' },
  { bloco: 'produtos_destaque', titulo: 'Produtos em destaque' },
  { bloco: 'alegacoes', titulo: 'Alegações aprovadas' },
  { bloco: 'contato', titulo: 'Contato e rodapé' },
]

export function blocosDoTipo(tipo: TipoConteudo) {
  return tipo === 'folder' ? BLOCOS_FOLDER : BLOCOS_PROPOSTA
}

/** Três fontes declaradas por bloco (decisão do champion 2026-10-28). */
export const FONTES_CONTEUDO = [
  'Documentos comerciais vigentes da Florus',
  'Catálogo governado (produtos aprovados)',
  'Regulatório/ANVISA (alegações)',
] as const

/** Vigência padrão da estrutura (editável por bloco, mesma regra do catálogo). */
export const VIGENCIA_PADRAO = '2026-12-31'

/** RN-3.001 + RN-3.002: pendências nomeadas; nunca silencioso. */
export function calcularPendenciasConteudo(c: Partial<Conteudo>): string[] {
  const pend: string[] = []
  if (!c.titulo) pend.push('campo_minimo_ausente:titulo')
  if (!c.corpo || !c.corpo.trim()) pend.push('campo_minimo_ausente:corpo')
  if (!c.fonte) pend.push('fonte_nao_declarada')
  if (c.vigencia_fim) {
    const [y, m, d] = c.vigencia_fim.slice(0, 10).split('-').map(Number)
    if (y && m && d) {
      const vig = new Date(Date.UTC(y, m - 1, d, 23, 59, 59))
      if (vig.getTime() < Date.now()) pend.push('vigencia_vencida')
    }
  }
  return pend
}

/** Status derivado das pendências (o hook server-side aplica a mesma regra). */
export function statusDerivadoConteudo(c: Partial<Conteudo>): StatusConteudo {
  if (calcularPendenciasConteudo(c).length > 0) return 'pendente_aprovacao'
  return c.status === 'aprovado' ? 'aprovado' : c.status || 'rascunho'
}

/** Padrão RN-2.002/CA-3-002: vendedor vê SOMENTE aprovado e sem pendência. */
export function visivelAoVendedorConteudo(c: Conteudo): boolean {
  return c.status === 'aprovado' && calcularPendenciasConteudo(c).length === 0
}

/** RN-3.003: já existe versão vigente do mesmo tipo+bloco (entre não substituídos)? */
export function blocoDuplicado(
  novo: { tipo: TipoConteudo; bloco: string; id?: string },
  vigentes: Conteudo[],
): Conteudo | undefined {
  return vigentes.find(
    (e) =>
      e.tipo === novo.tipo &&
      e.bloco === novo.bloco &&
      e.status !== 'substituido' &&
      e.id !== novo.id,
  )
}

/** Rótulo humano de pendência para a tela. */
export function rotuloPendenciaConteudo(pend: string): string {
  const [tipo, campo] = pend.split(':')
  switch (tipo) {
    case 'campo_minimo_ausente':
      return `Campo mínimo ausente: ${campo}`
    case 'fonte_nao_declarada':
      return 'Fonte não declarada'
    case 'vigencia_vencida':
      return 'Vigência vencida'
    default:
      return pend
  }
}
