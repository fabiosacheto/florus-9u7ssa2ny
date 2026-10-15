/* T-F2-001 — Cadastro governado de produtos (SPEC-2-001).
   Espelha scripts/tf2001-tdd.py (GREEN 11/11): pendências nomeadas decidem o status
   (RN-2.001/2.002); vendedor vê SOMENTE aprovado sem pendência (CA-2-002/003);
   SKU duplicado bloqueado (RN-2.004); exclusão nunca — substituição com trilha (RN-2.005).
   Densidade é OPCIONAL (não é campo mínimo) — obrigatoriedade dela é da SPEC-2-002. */

export interface Produto {
  id?: string
  produto_id: string
  nome: string
  linha: string
  sku: string
  unidade: 'mL' | 'g' | ''
  densidade: number | null
  preco_kg: number | null
  lote_minimo: number | null
  taxas: Record<string, number>
  fonte: string
  vigencia_fim: string // "YYYY-MM-DD" ou ""
  status: 'rascunho' | 'pendente_aprovacao' | 'aprovado' | 'substituido'
  pendencias: string[]
  versao: number
  substituido_por: string
  responsavel_id: string
  responsavel_nome: string
  created?: string
  updated?: string
}

export const CAMPOS_MINIMOS = ['unidade', 'preco_kg', 'lote_minimo'] as const

/** RN-2.001 + RN-2.002: pendências nomeadas; nunca silencioso.
    Número ≤ 0 é AUSENTE (o PocketBase normaliza number ausente para 0 — prova PROD-T09). */
export function calcularPendencias(p: Partial<Produto>): string[] {
  const pend: string[] = []
  for (const c of CAMPOS_MINIMOS) {
    const v = p[c]
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && v <= 0))
      pend.push(`campo_minimo_ausente:${c}`)
  }
  if (!p.fonte) pend.push('fonte_nao_declarada')
  if (p.vigencia_fim) {
    const [y, m, d] = p.vigencia_fim.split('-').map(Number)
    if (y && m && d) {
      const vig = new Date(Date.UTC(y, m - 1, d, 23, 59, 59))
      if (vig.getTime() < Date.now()) pend.push('vigencia_vencida')
    }
  }
  return pend
}

/** Status derivado das pendências (o hook server-side aplica a mesma regra). */
export function statusDerivado(p: Partial<Produto>): Produto['status'] {
  const pend = calcularPendencias(p)
  if (pend.length > 0) return 'pendente_aprovacao'
  return p.status === 'aprovado' ? 'aprovado' : p.status || 'rascunho'
}

/** CA-2-002/003: vendedor vê SOMENTE aprovado e sem pendência. */
export function visivelAoVendedor(p: Produto): boolean {
  return p.status === 'aprovado' && calcularPendencias(p).length === 0
}

/** RN-2.004: mesmo SKU na mesma linha já existe (entre vigentes)?
    Considerações do champion (14/10): ao EDITAR um item existente, o próprio item
    não conta como duplicata (o SKU dele é o mesmo dele). */
export function skuDuplicado(
  novo: { sku: string; linha: string; id?: string },
  vigentes: Produto[],
): boolean {
  return vigentes.some(
    (e) =>
      e.sku === novo.sku &&
      e.linha === novo.linha &&
      e.status !== 'substituido' &&
      e.id !== novo.id,
  )
}

/** Rótulo humano de pendência para a tela. */
export function rotuloPendencia(pend: string): string {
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
