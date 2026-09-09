import React, { useState } from 'react'
import { MoreHorizontal, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PedidoTrello, TrelloColuna } from '@/types/trello'
import { TrelloCard } from './TrelloCard'

interface TrelloColumnProps {
  coluna: TrelloColuna
  pedidos: PedidoTrello[]
  aoClicarCard: (pedido: PedidoTrello) => void
  aoIniciarArrastoCard: (e: React.DragEvent, pedido: PedidoTrello) => void
  aoArrastarSobreColuna: (e: React.DragEvent, colunaId: string) => void
  aoSoltarNaColuna: (e: React.DragEvent, colunaId: string) => void
  aoArrastarSobreCard: (e: React.DragEvent, cardIndex: number) => void
  aoSoltarNoCard: (e: React.DragEvent, colunaId: string, cardIndex: number) => void
  cardSendoArrastado: PedidoTrello | null
  targetCardIndex: { colunaId: string; index: number } | null
  aoCriarCardRapido: (colunaId: string, nomeCliente: string) => Promise<void>
  aoExcluirColuna?: (colunaId: string) => void
}

export function TrelloColumn({
  coluna,
  pedidos,
  aoClicarCard,
  aoIniciarArrastoCard,
  aoArrastarSobreColuna,
  aoSoltarNaColuna,
  aoArrastarSobreCard,
  aoSoltarNoCard,
  cardSendoArrastado,
  targetCardIndex,
  aoCriarCardRapido,
  aoExcluirColuna,
}: TrelloColumnProps) {
  const [adicionando, setAdicionando] = useState(false)
  const [novoTitulo, setNovoTitulo] = useState('')
  const [salvandoRapido, setSalvandoRapido] = useState(false)

  async function handleConfirmarNovoCard() {
    if (!novoTitulo.trim()) return
    setSalvandoRapido(true)
    try {
      await aoCriarCardRapido(coluna.id, novoTitulo.trim())
      setNovoTitulo('')
      setAdicionando(false)
    } finally {
      setSalvandoRapido(false)
    }
  }

  return (
    <div
      onDragOver={(e) => aoArrastarSobreColuna(e, coluna.id)}
      onDrop={(e) => aoSoltarNaColuna(e, coluna.id)}
      className="flex flex-col flex-shrink-0 w-72 sm:w-80 max-h-full rounded-xl bg-[#ebecf0]/90 dark:bg-neutral-900/90 backdrop-blur-sm shadow-md border border-white/20 dark:border-neutral-700/40 text-neutral-800 dark:text-neutral-100"
    >
      {/* Cabeçalho da Lista Trello */}
      <div className="flex items-center justify-between px-3.5 py-3 select-none">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-sm tracking-tight text-neutral-800 dark:text-neutral-100">
            {coluna.titulo}
          </h3>
          <span className="flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-semibold bg-neutral-300/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
            {pedidos.length}
          </span>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/80 dark:hover:bg-neutral-800 rounded-md"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44 text-xs">
            <DropdownMenuItem onClick={() => setAdicionando(true)}>
              Adicionar cartão
            </DropdownMenuItem>
            {aoExcluirColuna && (
              <DropdownMenuItem
                className="text-red-600 focus:text-red-600"
                onClick={() => aoExcluirColuna(coluna.id)}
              >
                Remover lista
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Lista de Cartões (Scroll vertical caso a lista fique longa) */}
      <div className="flex-1 px-2 pb-2 space-y-2 overflow-y-auto min-h-[30px] max-h-[calc(100vh-220px)] scrollbar-thin">
        {pedidos.map((pedido, idx) => (
          <TrelloCard
            key={pedido.id}
            pedido={pedido}
            index={idx}
            aoClicar={aoClicarCard}
            aoIniciarArrasto={aoIniciarArrastoCard}
            aoArrastarSobre={(e) => aoArrastarSobreCard(e, idx)}
            aoSoltarNoCard={(e) => aoSoltarNoCard(e, coluna.id, idx)}
            arrastando={cardSendoArrastado?.id === pedido.id}
            isTargetCard={targetCardIndex?.colunaId === coluna.id && targetCardIndex?.index === idx}
          />
        ))}

        {/* Placeholder quando a lista estiver vazia para indicar dropzone */}
        {pedidos.length === 0 && !adicionando && (
          <div className="h-16 rounded-lg border-2 border-dashed border-neutral-300/70 dark:border-neutral-700/60 flex items-center justify-center text-xs text-neutral-400 select-none">
            Solte um cartão aqui
          </div>
        )}

        {/* Formulário inline "+ Adicionar cartão" estilo Trello */}
        {adicionando && (
          <div className="bg-white dark:bg-neutral-800 p-2.5 rounded-lg shadow-sm border border-neutral-200 dark:border-neutral-700 space-y-2">
            <Input
              value={novoTitulo}
              onChange={(e) => setNovoTitulo(e.target.value)}
              placeholder="Insira o título deste cartão..."
              className="text-xs bg-transparent border-0 ring-0 focus-visible:ring-1 focus-visible:ring-blue-500 shadow-none px-1"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleConfirmarNovoCard()
                } else if (e.key === 'Escape') {
                  setAdicionando(false)
                }
              }}
            />
            <div className="flex items-center gap-1.5 pt-1">
              <Button
                size="sm"
                className="h-7 text-xs bg-blue-600 hover:bg-blue-700 text-white font-medium"
                onClick={handleConfirmarNovoCard}
                disabled={salvandoRapido || !novoTitulo.trim()}
              >
                {salvandoRapido ? 'Adicionando...' : 'Adicionar cartão'}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-neutral-500 hover:text-neutral-800"
                onClick={() => setAdicionando(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Rodapé da Lista: "+ Adicionar um cartão" */}
      {!adicionando && (
        <div className="p-2 pt-0">
          <button
            type="button"
            onClick={() => setAdicionando(true)}
            className="flex items-center gap-1.5 w-full px-3 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 rounded-lg transition-colors text-left"
          >
            <Plus className="h-4 w-4 text-neutral-500" />
            <span>Adicionar um cartão</span>
          </button>
        </div>
      )}
    </div>
  )
}
