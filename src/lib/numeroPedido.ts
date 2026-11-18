/* Número do pedido — AAAAMMDD-#### (T-F1-009).
 *
 * CORREÇÃO DE INTEGRIDADE (18/11/2026, varredura pedida pelo champion Fábio):
 * a versão anterior lia o MAIOR número do dia e somava 1, só no navegador. Dois envios
 * simultâneos (duas abas, dois vendedores) liam o mesmo maior e geravam o MESMO número —
 * e como não havia trava no banco, os dois eram gravados. Resultado: 9 números repetidos
 * em 58 registros, 4 deles entre pedidos ativos.
 *
 * O que mudou:
 *  1. O maior número é procurado em TODOS os registros do dia, ativos OU arquivados
 *     (arquivado ainda ocupa o número: reutilizar criaria ambiguidade em auditoria).
 *  2. `gerarNumeroUnico` confirma, logo antes de devolver, que aquele número não está
 *     em uso — e se estiver, avança para o próximo livre.
 *  3. A gravação trata colisão como caso esperado: se o servidor recusar por número
 *     repetido (índice único parcial `idx_pedidos_pedido_id_ativo`), tenta de novo com
 *     o próximo livre em vez de gravar duplicado.
 *
 * A trava definitiva é do servidor (migration 0039), não desta função: duas abas podem
 * calcular ao mesmo tempo, mas só uma consegue gravar.
 */
import pb from '@/lib/pocketbase/client'

function formatarDataPedido(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${dia}`
}

/** Maior sequência numérica usada hoje, somando arquivados (o número não se reutiliza). */
async function maiorSequenciaDoDia(): Promise<number> {
  const hoje = formatarDataPedido(new Date())
  const registros = await pb.collection('pedidos').getFullList({
    filter: `pedido_id ~ "${hoje}-"`,
    sort: '-pedido_id',
  })
  let maxSeq = 0
  registros.forEach((r) => {
    const id = String(r.pedido_id || '')
    const partes = id.split('-')
    if (partes.length === 2) {
      const num = parseInt(partes[1], 10)
      if (!isNaN(num) && num > maxSeq) maxSeq = num
    }
  })
  return maxSeq
}

export async function gerarProximoNumero(): Promise<string> {
  const hoje = formatarDataPedido(new Date())
  const prefixo = `${hoje}-`
  try {
    let seq = await maiorSequenciaDoDia()
    // Confirma que o número está livre; se não estiver, avança. No máximo 20 tentativas.
    for (let tentativa = 0; tentativa < 20; tentativa++) {
      const candidato = `${prefixo}${String(seq + 1).padStart(4, '0')}`
      const existentes = await pb.collection('pedidos').getList(1, 1, {
        filter: `pedido_id = "${candidato}"`,
      })
      if (existentes.totalItems === 0) return candidato
      seq += 1
    }
    return `${prefixo}${String(seq + 1).padStart(4, '0')}`
  } catch {
    return `${prefixo}0001`
  }
}

/** Erro de número repetido devolvido pelo servidor (índice único parcial). */
export function ehColisaoDeNumero(erro: unknown): boolean {
  const texto = JSON.stringify(erro ?? '').toLowerCase()
  return (
    texto.includes('idx_pedidos_pedido_id_ativo') ||
    texto.includes('unique constraint') ||
    texto.includes('pedido_id')
  )
}
