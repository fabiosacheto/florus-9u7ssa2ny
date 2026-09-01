/* Cotação — Tabela derivada da Avaliação do Pedido
   - Para cada linha de produto da Avaliação, busca o produto na tabela de custos
   - Calcula o custo unitário:
       custo_unitario = (valor_kg / 1000) * tamanho_embalagem + mao_de_obra
       onde mao_de_obra = coluna G (até 300 mL) ou coluna H (mais que 300 mL)
   - Colunas: ID | Descrição | mL/g | Valor unitário | Quantidade | Total produção | Anvisa | Subtotal
   - Fonte: src/data/tabela-custos.json (Tabela de Preços jan-2025, fornecida pelo champion) */

import { useEffect, useState } from 'react'
import tabelaCustos from '@/data/tabela-custos.json'

interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
}

interface LinhaCotacao {
  id: string
  produtoId: string
  descricao: string
  tamanho: string
  tamanhoNumero: number | null
  valor_kg: number | null
  mao_obra: number | null
  custo_unitario: number | null
  quantidade: number | null
  total_producao: number | null
  anvisa: number | null
  subtotal: number | null
  encontrado: boolean
}

// Extrai o número do tamanho: "30g" -> 30, "500mL" -> 500, "1L" -> 1000, "barra 90g" -> 90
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

// Normaliza para comparação de nomes (remove acentos, caixa baixa, espaços)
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

interface CotacaoProps {
  produtos: ItemProduto[]
}

export default function Cotacao({ produtos }: CotacaoProps) {
  const [linhas, setLinhas] = useState<LinhaCotacao[]>([])
  const [naoEncontrados, setNaoEncontrados] = useState<string[]>([])

  useEffect(() => {
    const tabelaPorNome = new Map<string, (typeof tabelaCustos.produtos)[number]>()
    tabelaCustos.produtos.forEach((p) => tabelaPorNome.set(normalizar(p.descricao), p))

    const novas: LinhaCotacao[] = []
    const faltantes: string[] = []
    produtos.forEach((item) => {
      const nome = item.produto.trim()
      if (!nome) return
      const chave = normalizar(nome)
      const produtoTabela = chave ? tabelaPorNome.get(chave) : undefined

      if (!produtoTabela) {
        faltantes.push(nome)
        novas.push({
          id: item.id,
          produtoId: '—',
          descricao: nome,
          tamanho: item.tamanho || '',
          tamanhoNumero: null,
          valor_kg: null,
          mao_obra: null,
          custo_unitario: null,
          quantidade: item.quantidade
            ? parseInt(item.quantidade.replace(/\D/g, ''), 10) || null
            : null,
          total_producao: null,
          anvisa: null,
          subtotal: null,
          encontrado: false,
        })
        return
      }

      const { numero, rotulo } = extrairTamanho(item.tamanho || '')
      const quantidade = item.quantidade
        ? parseInt(item.quantidade.replace(/\D/g, ''), 10) || null
        : null
      const maoObra =
        numero !== null
          ? numero <= 300
            ? produtoTabela.mao_obra_ate_300ml
            : produtoTabela.mao_obra_mais_300ml
          : null
      const custoUnitario =
        numero !== null && produtoTabela.valor_kg !== null
          ? (produtoTabela.valor_kg / 1000) * numero + (maoObra ?? 0)
          : null
      const totalProducao =
        custoUnitario !== null && quantidade !== null ? custoUnitario * quantidade : null
      const subtotal =
        totalProducao !== null && produtoTabela.anvisa != null
          ? totalProducao + produtoTabela.anvisa
          : totalProducao

      novas.push({
        id: item.id,
        produtoId: produtoTabela.id,
        descricao: produtoTabela.descricao,
        tamanho: rotulo,
        tamanhoNumero: numero,
        valor_kg: produtoTabela.valor_kg,
        mao_obra: maoObra,
        custo_unitario: custoUnitario,
        quantidade,
        total_producao: totalProducao,
        anvisa: produtoTabela.anvisa,
        subtotal,
        encontrado: true,
      })
    })
    setLinhas(novas)
    setNaoEncontrados(faltantes)
  }, [produtos])

  const totalGeral = linhas.reduce((acc, l) => acc + (l.subtotal ?? 0), 0)

  return (
    <section className="space-y-4">
      <h3 className="text-base font-semibold border-b pb-1">Cotação</h3>
      <p className="text-sm text-muted-foreground">
        Cálculo do custo unitário: (valor do kg ÷ 1000) × tamanho da embalagem + mão de obra (coluna
        G para até 300 mL; coluna H para mais de 300 mL).
      </p>
      {naoEncontrados.length > 0 && (
        <div className="rounded-md bg-yellow-50 border border-yellow-200 px-3 py-2 text-sm text-yellow-800">
          <strong>Produto(s) não encontrado(s) na tabela de custos:</strong>{' '}
          {naoEncontrados.join(', ')}
        </div>
      )}
      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-muted/50">
              <th className="text-left px-3 py-2 font-medium">ID</th>
              <th className="text-left px-3 py-2 font-medium">Descrição do produto</th>
              <th className="text-left px-3 py-2 font-medium">mL ou gramas</th>
              <th className="text-right px-3 py-2 font-medium">Valor unitário</th>
              <th className="text-right px-3 py-2 font-medium">Qtd. a produzir</th>
              <th className="text-right px-3 py-2 font-medium">Total da produção</th>
              <th className="text-right px-3 py-2 font-medium">Valor da Anvisa</th>
              <th className="text-right px-3 py-2 font-medium">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-center text-muted-foreground">
                  Adicione produto(s) na Avaliação do Pedido para gerar a cotação.
                </td>
              </tr>
            ) : (
              linhas.map((l) => (
                <tr key={l.id} className="border-t">
                  <td className="px-3 py-2 font-mono text-xs">{l.produtoId || '—'}</td>
                  <td className="px-3 py-2">{l.descricao}</td>
                  <td className="px-3 py-2">{l.tamanho || '—'}</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(l.custo_unitario)}</td>
                  <td className="px-3 py-2 text-right">{l.quantidade ?? '—'}</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(l.total_producao)}</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(l.anvisa)}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatarMoeda(l.subtotal)}</td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/50 font-semibold">
              <td colSpan={7} className="px-3 py-2 text-right">
                Total Geral
              </td>
              <td className="px-3 py-2 text-right">{formatarMoeda(totalGeral)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
