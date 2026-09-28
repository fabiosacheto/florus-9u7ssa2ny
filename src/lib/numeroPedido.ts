/* T-F1-009 — Geração do número de pedido (AAAAMMDD-####).
   Extraída para reuso no rollback (DetalhePedido). O Formulário mantém sua própria
   cópia congelada — não alterá-la (trava do formulário). Mesmo algoritmo: maior
   sequência do dia + 1, com 4 dígitos. */
import pb from '@/lib/pocketbase/client'

function formatarDataPedido(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${dia}`
}

export async function gerarProximoNumero(): Promise<string> {
  const hoje = formatarDataPedido(new Date())
  const prefixo = `${hoje}-`
  try {
    const registros = await pb.collection('pedidos').getFullList({
      filter: `pedido_id ~ "${prefixo}"`,
      sort: '-pedido_id',
    })
    let maxSeq = 0
    registros.forEach((r) => {
      const partes = r.pedido_id.split('-')
      if (partes.length === 2) {
        const num = parseInt(partes[1], 10)
        if (!isNaN(num) && num > maxSeq) maxSeq = num
      }
    })
    return `${prefixo}${String(maxSeq + 1).padStart(4, '0')}`
  } catch {
    return `${prefixo}0001`
  }
}
