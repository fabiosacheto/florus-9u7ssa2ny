/* Cotação — Tabela derivada da Avaliação do Pedido
   - Para cada linha de produto da Avaliação, mostra ANTES a linha do cliente
     (o que ele pediu: descrição, tamanho, objetivo de custo, quantidade)
     e, embaixo, a SUGESTÃO de produtos da tabela de custos compatíveis com a
     descrição digitada, ordenados pela proximidade do objetivo de custo.
   - O vendedor seleciona o produto mais próximo; a linha da cotação é calculada
     com o produto selecionado.
   - Cálculo do custo unitário:
       custo_unitario = (valor_kg / 1000) * tamanho_embalagem + mao_de_obra
       mao_de_obra = coluna G (até 300 mL) ou coluna H (mais que 300 mL)
   - Fonte: src/data/tabela-custos.json (Tabela de Preços jan-2025) */

import { useMemo, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import tabelaCustos from '@/data/tabela-custos.json'

interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
}

interface ProdutoTabela {
  id: string
  descricao: string
  valor_kg: number
  anvisa: number
  mao_obra_ate_300ml: number
  mao_obra_mais_300ml: number
}

interface Sugestao {
  idx: string
  produto: ProdutoTabela
  score: number
  custoUnitario: number | null
}

// Extrai o número do tamanho: "30g" -> 30, "500mL" -> 500, "1L" -> 1000
function extrairTamanho(tamanho: string): { numero: number | null; rotulo: string } {
  if (!tamanho || !tamanho.trim()) return { numero: null, rotulo: '' }
  const s = tamanho.trim().toLowerCase()
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|g|kg|un|unid)?/)
  if (!m) return { numero: null, rotulo: s }
  let num = parseFloat(m[1].replace(',', '.'))
  const unidade = m[2] || ''
  let rotulo = s
  switch (unidade) {
    case 'l':
      num *= 1000
      rotulo = `${num} mL`
      break
    case 'kg':
      num *= 1000
      rotulo = `${num} g`
      break
    default:
      rotulo = s
  }
  return { numero: isNaN(num) ? null : num, rotulo }
}

// Parse de valor monetário brasileiro ("1.500,00" -> 1500)
function parseValor(valor: string): number {
  if (!valor) return NaN
  let s = valor.trim().replace(/[R$\s]/g, '')
  s = s.replace(/\./g, '').replace(',', '.')
  const n = parseFloat(s)
  return isNaN(n) ? NaN : n
}

// Normaliza para comparação de nomes (remove acentos, caixa baixa)
function normalizar(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
}

function formatarMoeda(v: number | null): string {
  if (v === null || isNaN(v)) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Tabela indexada com chave única (IDs podem se repetir na planilha)
const TABELA: (ProdutoTabela & { idx: string })[] = tabelaCustos.produtos.map((p, i) => ({
  ...p,
  idx: `t-${i}`,
}))

interface CotacaoProps {
  produtos: ItemProduto[]
}

export default function Cotacao({ produtos }: CotacaoProps) {
  // Seleção do vendedor por linha: item.id -> idx do produto na tabela
  const [selecoes, setSelecoes] = useState<Record<string, string>>({})

  const linhas = useMemo(() => {
    return produtos
      .filter((item) => item.produto.trim())
      .map((item) => {
        const { numero, rotulo } = extrairTamanho(item.tamanho || '')
        const objetivo = parseValor(item.objetivo_custo || '')
        const quantidade = item.quantidade
          ? parseInt(item.quantidade.replace(/\D/g, ''), 10) || null
          : null

        // Sugestões: produtos da tabela compatíveis com a descrição digitada
        const palavras = normalizar(item.produto)
          .split(' ')
          .filter((w) => w.length > 2)
        const sugestoes: Sugestao[] = TABELA.map((p) => {
          const desc = normalizar(p.descricao)
          const score = palavras.filter((w) => desc.includes(w)).length
          const maoObra =
            numero !== null ? (numero <= 300 ? p.mao_obra_ate_300ml : p.mao_obra_mais_300ml) : null
          const custoUnitario =
            numero !== null ? (p.valor_kg / 1000) * numero + (maoObra ?? 0) : null
          return { idx: p.idx, produto: p, score, custoUnitario }
        }).filter((s) => s.score > 0)

        // Ordenação: mais próximo do objetivo de custo; sem objetivo, melhor score
        if (!isNaN(objetivo) && objetivo > 0) {
          sugestoes.sort((a, b) => {
            const da = a.custoUnitario !== null ? Math.abs(a.custoUnitario - objetivo) : Infinity
            const db = b.custoUnitario !== null ? Math.abs(b.custoUnitario - objetivo) : Infinity
            return da - db || b.score - a.score
          })
        } else {
          sugestoes.sort((a, b) => b.score - a.score)
        }

        const selecionadoIdx = selecoes[item.id] ?? sugestoes[0]?.idx ?? ''
        const selecionado = sugestoes.find((s) => s.idx === selecionadoIdx) ?? null

        const maoObra =
          selecionado && numero !== null
            ? numero <= 300
              ? selecionado.produto.mao_obra_ate_300ml
              : selecionado.produto.mao_obra_mais_300ml
            : null
        const custoUnitario =
          selecionado && numero !== null
            ? (selecionado.produto.valor_kg / 1000) * numero + (maoObra ?? 0)
            : null
        const totalProducao =
          custoUnitario !== null && quantidade !== null ? custoUnitario * quantidade : null
        const subtotal =
          totalProducao !== null && selecionado ? totalProducao + selecionado.produto.anvisa : null

        return {
          item,
          sugestoes,
          selecionado,
          tamanho: rotulo,
          quantidade,
          objetivo,
          custoUnitario,
          totalProducao,
          subtotal,
        }
      })
  }, [produtos, selecoes])

  const totalGeral = linhas.reduce((acc, l) => acc + (l.subtotal ?? 0), 0)

  return (
    <section className="space-y-4">
      <h3 className="text-base font-semibold border-b pb-1">Cotação</h3>
      <p className="text-sm text-muted-foreground">
        Agora vamos fazer o projeto para o cliente, conforme a solicitação acima.
      </p>
      {linhas.length === 0 ? (
        <div className="border rounded-lg px-3 py-4 text-center text-sm text-muted-foreground">
          Adicione produto(s) na Avaliação do Pedido para gerar a cotação.
        </div>
      ) : (
        <div className="space-y-4">
          {linhas.map((l) => (
            <div key={l.item.id} className="border rounded-lg overflow-hidden">
              {/* Linha do CLIENTE — o que foi pedido na Avaliação do Pedido */}
              <div className="bg-muted/40 px-3 py-2 text-sm flex flex-wrap gap-x-6 gap-y-1">
                <span className="font-medium text-muted-foreground">Pedido do cliente:</span>
                <span>
                  <strong>{l.item.produto}</strong>
                </span>
                <span>
                  Tamanho: <strong>{l.item.tamanho || '—'}</strong>
                </span>
                <span>
                  Objetivo de custo:{' '}
                  <strong>
                    {l.item.objetivo_custo ? formatarMoeda(parseValor(l.item.objetivo_custo)) : '—'}
                  </strong>
                </span>
                <span>
                  Quantidade: <strong>{l.item.quantidade || '—'}</strong>
                </span>
                {l.item.referencia && (
                  <span>
                    Referência: <strong>{l.item.referencia}</strong>
                  </span>
                )}
              </div>

              {/* Sugestão de produto da tabela (o vendedor seleciona) */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="text-left px-3 py-2 font-medium">ID</th>
                      <th className="text-left px-3 py-2 font-medium min-w-[280px]">
                        Produto (sugestões da tabela)
                      </th>
                      <th className="text-left px-3 py-2 font-medium">mL ou gramas</th>
                      <th className="text-right px-3 py-2 font-medium">Valor unitário</th>
                      <th className="text-right px-3 py-2 font-medium">Qtd. a produzir</th>
                      <th className="text-right px-3 py-2 font-medium">Total da produção</th>
                      <th className="text-right px-3 py-2 font-medium">Valor da Anvisa</th>
                      <th className="text-right px-3 py-2 font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t align-top">
                      <td className="px-3 py-2 font-mono text-xs">
                        {l.selecionado?.produto.id || '—'}
                      </td>
                      <td className="px-3 py-2">
                        {l.sugestoes.length === 0 ? (
                          <span className="text-xs text-yellow-800 bg-yellow-50 border border-yellow-200 rounded px-2 py-1">
                            Nenhum produto compatível — revise a descrição na Avaliação do Pedido
                          </span>
                        ) : (
                          <Select
                            value={l.selecionado?.idx ?? ''}
                            onValueChange={(idx) =>
                              setSelecoes((prev) => ({ ...prev, [l.item.id]: idx }))
                            }
                          >
                            <SelectTrigger className="w-full min-w-[260px]">
                              <SelectValue placeholder="Selecione o produto" />
                            </SelectTrigger>
                            <SelectContent>
                              {l.sugestoes.map((s) => (
                                <SelectItem key={s.idx} value={s.idx}>
                                  {s.produto.descricao}
                                  {s.custoUnitario !== null
                                    ? ` — ${formatarMoeda(s.custoUnitario)}/un`
                                    : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </td>
                      <td className="px-3 py-2">{l.tamanho || '—'}</td>
                      <td className="px-3 py-2 text-right">{formatarMoeda(l.custoUnitario)}</td>
                      <td className="px-3 py-2 text-right">{l.quantidade ?? '—'}</td>
                      <td className="px-3 py-2 text-right">{formatarMoeda(l.totalProducao)}</td>
                      <td className="px-3 py-2 text-right">
                        {formatarMoeda(l.selecionado ? l.selecionado.produto.anvisa : null)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">
                        {formatarMoeda(l.subtotal)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {/* Total Geral */}
          <div className="border rounded-lg">
            <table className="w-full text-sm">
              <tfoot>
                <tr className="border-t bg-muted/50 font-semibold">
                  <td className="px-3 py-2 text-right">Total Geral</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(totalGeral)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
