/* Seção de Produtos — Tabela dinâmica
   - Cada linha: Produto, Tamanho (mL/g), Objetivo de custo, Quantidade, Referência
   - Múltiplas entradas por produto (diferentes tamanhos)
   - Adicionar/remover linhas
   - Sem julgamento — apenas coleta */

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Trash2, Plus } from 'lucide-react'

export interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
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
            {idx === 0 || itens[idx - 1]?.produto !== item.produto ? (
              <>
                <Label className="text-xs md:sr-only">Produto</Label>
                <Input
                  value={item.produto}
                  onChange={(e) => atualizar(item.id, 'produto', e.target.value)}
                  placeholder="Ex: Shampoo hidratante para cabelos quimicamente tratados"
                />
              </>
            ) : (
              <div className="h-10" />
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Tamanho</Label>
            <Input
              value={item.tamanho}
              onChange={(e) => atualizar(item.id, 'tamanho', e.target.value)}
              placeholder="Ex: 1L, 500mL, 100g"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Obj. Custo (R$)</Label>
            <Input
              value={item.objetivo_custo}
              onChange={(e) => atualizar(item.id, 'objetivo_custo', e.target.value)}
              placeholder="Ex: 90,00"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs md:sr-only">Qtd.</Label>
            <Input
              value={item.quantidade}
              onChange={(e) => atualizar(item.id, 'quantidade', e.target.value)}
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
