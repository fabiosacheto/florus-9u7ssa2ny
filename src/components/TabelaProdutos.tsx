/* Seção de Produtos — Tabela dinâmica
   - Cada linha: Produto, Tamanho (mL/g), Objetivo de custo, Quantidade, Referência
   - Múltiplas entradas por produto (diferentes tamanhos)
   - Adicionar/remover linhas
   - Sem julgamento — apenas coleta
   - Emenda champion (13/10/2026): máscaras padronizadas — Tamanho ganha unidade
     automática (mL para líquidos: perfume/sérum/body splash/aromatizador/
     desodorante spray; g para pastosos: hidratante/condicionador/máscara/creme/
     desodorante creme), evitando "1L" vs "1000mL"; Obj. Custo com R$ e Qtd. com un. */

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Trash2, Plus } from 'lucide-react'

// Líquidos (mL) × pastosos (g) — emenda champion 13/10. O sufixo é fixado pela
// descrição do produto; o vendedor digita só o número (ex.: "100" → "100 mL").
const LIQUIDOS =
  /perfume|serum|sérum|body splash|aromatizador|spray|col[oó]nia|home spray|difusor|[oó]leo essencial|cleansing oil|[aá]gua micelar|t[oô]nico|micelar/i
const PASTOSOS =
  /hidratante|condicionador|m[aá]scara|creme|desodorante creme|pomada|b[aá]lsamo|gel|pasta|sabonete (creme|barra)/i

function unidadeDe(produto: string): 'mL' | 'g' {
  const s = produto.toLowerCase()
  if (LIQUIDOS.test(s)) return 'mL'
  if (PASTOSOS.test(s)) return 'g'
  return 'mL' // líquido é o padrão da indústria; sem proibição — nunca bloquear
}

function mascararNumeroBR(v: string): string {
  if (!v) return ''
  const n = v.replace(/[^\d,]/g, '').replace(/,/, ',')
  if (!n) return ''
  return n
}

function mascararMoeda(v: string): string {
  if (!v) return ''
  let s = v.replace(/[^\d,]/g, '')
  if (!s) return ''
  // normaliza múltiplas vírgulas: mantém a última
  const ultima = s.lastIndexOf(',')
  if (s.indexOf(',') !== ultima) s = s.slice(0, ultima).replace(/,/g, '') + s.slice(ultima)
  return 'R$ ' + s
}

function mascararQuantidade(v: string): string {
  if (!v) return ''
  const s = v.replace(/[^\d]/g, '')
  if (!s) return ''
  return s + ' un'
}

export interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
  // E2 (champion 18/10): produto da tabela jan-2025 escolhido na Cotação —
  // é o vínculo único com o catálogo (a Composição usa este campo).
  produto_id?: string
}

interface TabelaProdutosProps {
  itens: ItemProduto[]
  onChange: (itens: ItemProduto[]) => void
}

let seq = 0
function novoId(): string {
  seq += 1
  return `item-${Date.now()}-${seq}`
}

export function novaLinha(produto?: string): ItemProduto {
  return {
    id: novoId(),
    produto: produto || '',
    tamanho: '',
    objetivo_custo: '',
    quantidade: '',
    referencia: '',
  }
}

export default function TabelaProdutos({ itens, onChange }: TabelaProdutosProps) {
  function atualizar(id: string, campo: keyof ItemProduto, valor: string) {
    onChange(itens.map((item) => (item.id === id ? { ...item, [campo]: valor } : item)))
  }

  function remover(id: string) {
    onChange(itens.filter((item) => item.id !== id))
  }

  function adicionar() {
    onChange([...itens, novaLinha()])
  }

  function adicionarComMesmoProduto() {
    const ultimo = itens[itens.length - 1]
    onChange([...itens, novaLinha(ultimo?.produto || '')])
  }

  return (
    <div className="space-y-3">
      {/* Cabeçalho da tabela (desktop) */}
      <div className="hidden md:grid grid-cols-[2fr_1fr_1fr_1fr_1.5fr_40px] gap-2 px-1 text-xs font-medium text-muted-foreground">
        <span>Produto</span>
        <span>Tamanho</span>
        <span>Obj. Custo (R$)</span>
        <span>Qtd.</span>
        <span>Referência</span>
        <span></span>
      </div>

      {/* Linhas */}
      {itens.map((item, idx) => (
        <div
          key={item.id}
          className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_1fr_1.5fr_40px] gap-2 items-start p-3 border rounded-lg bg-muted/30"
        >
          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Produto</Label>
            <Input
              value={item.produto}
              onChange={(e) => atualizar(item.id, 'produto', e.target.value)}
              placeholder="Ex: Shampoo hidratante para cabelos quimicamente tratados"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Tamanho</Label>
            <div className="flex items-center gap-1">
              <Input
                value={item.tamanho}
                onChange={(e) => atualizar(item.id, 'tamanho', mascararNumeroBR(e.target.value))}
                inputMode="decimal"
                placeholder={unidadeDe(item.produto) === 'mL' ? 'Ex: 100 (mL)' : 'Ex: 100 (g)'}
              />
              <span className="text-xs text-muted-foreground w-8 shrink-0">
                {unidadeDe(item.produto)}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Obj. Custo (R$)</Label>
            <Input
              value={item.objetivo_custo}
              onChange={(e) => atualizar(item.id, 'objetivo_custo', mascararMoeda(e.target.value))}
              inputMode="decimal"
              placeholder="Ex: 90,00"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Qtd.</Label>
            <Input
              value={item.quantidade}
              onChange={(e) => atualizar(item.id, 'quantidade', mascararQuantidade(e.target.value))}
              inputMode="numeric"
              placeholder="Ex: 300"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Referência</Label>
            <Input
              value={item.referencia}
              onChange={(e) => atualizar(item.id, 'referencia', e.target.value)}
              placeholder="Ex: Keratase"
            />
          </div>

          <div className="flex items-end justify-center pt-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-10 w-10 text-muted-foreground hover:text-destructive"
              onClick={() => remover(item.id)}
              disabled={itens.length <= 1}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}

      {/* Botões de ação */}
      <div className="flex gap-2 pt-1">
        <Button variant="outline" size="sm" onClick={adicionar}>
          <Plus className="h-4 w-4 mr-1" />
          Nova linha de produto
        </Button>
        {itens.length > 0 && (
          <Button variant="outline" size="sm" onClick={adicionarComMesmoProduto}>
            <Plus className="h-4 w-4 mr-1" />
            Mesmo produto, novo tamanho
          </Button>
        )}
      </div>
    </div>
  )
}
