import { useState } from 'react'
import { TrelloBoard } from './trello/TrelloBoard'
import { PedidoTrello } from '@/types/trello'

interface PipeDashboardProps {
  onVoltar: () => void
  onAbrirFormularioCompleto?: (pedido?: unknown) => void
}

export default function PipeDashboard({ onVoltar, onAbrirFormularioCompleto }: PipeDashboardProps) {
  return (
    <div className="w-full h-full">
      <TrelloBoard
        tituloQuadro="Pipeline Comercial — Florus"
        onVoltar={onVoltar}
        onAbrirFormularioCompleto={(pedidoTrello?: PedidoTrello) => {
          if (onAbrirFormularioCompleto) {
            onAbrirFormularioCompleto(pedidoTrello)
          }
        }}
      />
    </div>
  )
}
