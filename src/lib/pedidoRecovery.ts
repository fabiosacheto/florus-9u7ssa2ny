export type StatusTentativa = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'falha_gravacao'

export interface TentativaRecuperacao<T> {
  pedido: T
  status: StatusTentativa
  proxima_acao: string
  salvo_em: string
  tentativas: number
}

const CHAVE_PREFIXO = 'florus_pedido_tentativa_v1:'

function chave(vendedorId: string): string {
  return `${CHAVE_PREFIXO}${vendedorId}`
}

export function carregarTentativa<T>(vendedorId: string): TentativaRecuperacao<T> | null {
  if (typeof window === 'undefined' || !vendedorId) return null

  try {
    const bruto = window.sessionStorage.getItem(chave(vendedorId))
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
): void {
  if (typeof window === 'undefined' || !vendedorId) return

  try {
    const tentativa: TentativaRecuperacao<T> = {
      pedido,
      status,
      proxima_acao: proximaAcao,
      salvo_em: new Date().toISOString(),
      tentativas,
    }
    window.sessionStorage.setItem(chave(vendedorId), JSON.stringify(tentativa))
  } catch {
    // A recuperação local é uma proteção adicional; não deve interromper o formulário.
  }
}

export function limparTentativa(vendedorId: string): void {
  if (typeof window === 'undefined' || !vendedorId) return

  try {
    window.sessionStorage.removeItem(chave(vendedorId))
  } catch {
    // Não bloqueia a conclusão do pedido se a limpeza do armazenamento falhar.
  }
}
