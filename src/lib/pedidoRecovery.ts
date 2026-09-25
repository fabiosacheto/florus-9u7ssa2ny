export type StatusTentativa = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'falha_gravacao'

export interface TentativaRecuperacao<T> {
  pedido: T
  status: StatusTentativa
  proxima_acao: string
  salvo_em: string
  tentativas: number
  // Linhagem da versão em edição no momento da falha (se houver) — sem isso a
  // recuperação trataria a versão como pedido novo no envio.
  versao_de?: { id: string; pedido_id: string; pedido_origem?: string; versao?: number } | null
}

const CHAVE_PREFIXO = 'florus_pedido_tentativa_v1:'

function chave(vendedorId: string): string {
  return `${CHAVE_PREFIXO}${vendedorId}`
}

export function carregarTentativa<T>(vendedorId: string): TentativaRecuperacao<T> | null {
  if (typeof window === 'undefined' || !vendedorId) return null

  try {
    const bruto = window.localStorage.getItem(chave(vendedorId))
    if (!bruto) return null
    const tentativa = JSON.parse(bruto) as TentativaRecuperacao<T>
    if (!tentativa || !tentativa.pedido) return null
    return tentativa
  } catch {
    return null
  }
}

export function salvarTentativa<T>(
  vendedorId: string,
  pedido: T,
  status: StatusTentativa,
  proximaAcao: string,
  tentativas = 0,
  versaoDe?: { id: string; pedido_id: string; pedido_origem?: string; versao?: number } | null,
): void {
  if (typeof window === 'undefined' || !vendedorId) return

  try {
    const tentativa: TentativaRecuperacao<T> = {
      pedido,
      status,
      proxima_acao: proximaAcao,
      salvo_em: new Date().toISOString(),
      tentativas,
      versao_de: versaoDe
        ? {
            id: versaoDe.id,
            pedido_id: versaoDe.pedido_id,
            pedido_origem: versaoDe.pedido_origem,
            versao: versaoDe.versao,
          }
        : null,
    }
    window.localStorage.setItem(chave(vendedorId), JSON.stringify(tentativa))
  } catch {
    // A recuperação local é uma proteção adicional; não deve interromper o formulário.
  }
}

export function limparTentativa(vendedorId: string): void {
  if (typeof window === 'undefined' || !vendedorId) return

  try {
    window.localStorage.removeItem(chave(vendedorId))
  } catch {
    // Não bloqueia a conclusão do pedido se a limpeza do armazenamento falhar.
  }
}
