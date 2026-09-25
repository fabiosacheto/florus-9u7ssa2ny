import React from 'react'
import { Badge } from '@/components/ui/badge'
import { AlignLeft, Calendar, CheckSquare, Clock, Package, User } from 'lucide-react'
import { CORES_PRIORIDADE, PedidoTrello, PrioridadePedido, TAG_CORES } from '@/types/trello'

interface TrelloCardProps {
  pedido: PedidoTrello
  index: number
  aoClicar: (pedido: PedidoTrello) => void
  aoIniciarArrasto: (e: React.DragEvent, pedido: PedidoTrello) => void
  aoArrastarSobre: (e: React.DragEvent, index: number) => void
  aoSoltarNoCard: (e: React.DragEvent, index: number) => void
  arrastando: boolean
  isTargetCard?: boolean
}

export function TrelloCard({
  pedido,
  index,
  aoClicar,
  aoIniciarArrasto,
  aoArrastarSobre,
  aoSoltarNoCard,
  arrastando,
  isTargetCard,
}: TrelloCardProps) {
  const nomeCliente = pedido.razao_social || pedido.nome_fantasia || pedido.empresa || 'Sem nome'
  const tags = Array.isArray(pedido.tags) ? pedido.tags : []
  const prioridade = (pedido.prioridade as PrioridadePedido) || 'normal'
  const corPrioridade = CORES_PRIORIDADE[prioridade] || CORES_PRIORIDADE.normal
  const condicoes = pedido.condicoes || {}
  const checklist = condicoes.checklist || []
  const concluidos = checklist.filter((item) => item.concluido).length
  const temDescricao = Boolean(condicoes.descricao)
  const produtos = Array.isArray(pedido.produtos) ? pedido.produtos : []

  function tempoFormatado(dataStr: string) {
    if (!dataStr) return ''
    const d = new Date(dataStr)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
  }

  // T-F1-006 (CA-1-010): idade do pedido em dias — sem prazo/SLA inventado.
  function idadeFormatada() {
    const d = new Date(pedido.created)
    if (isNaN(d.getTime())) return null
    const dias = Math.floor((Date.now() - d.getTime()) / 86400000)
    if (dias <= 0) return 'hoje'
    if (dias === 1) return 'há 1 dia'
    return `há ${dias} dias`
  }
  const idade = idadeFormatada()

  return (
    <div
      draggable
      onDragStart={(e) => aoIniciarArrasto(e, pedido)}
      onDragOver={(e) => aoArrastarSobre(e, index)}
      onDrop={(e) => aoSoltarNoCard(e, index)}
      onClick={() => aoClicar(pedido)}
      className={`group relative bg-white dark:bg-neutral-800 rounded-lg p-3 shadow-sm hover:shadow-md border border-neutral-200/90 dark:border-neutral-700/80 cursor-pointer select-none transition-all duration-150 ${
        arrastando
          ? 'opacity-40 rotate-1 scale-[0.98] border-dashed border-blue-400'
          : 'hover:border-neutral-300 dark:hover:border-neutral-600'
      } ${isTargetCard ? 'border-t-2 border-t-blue-500' : ''}`}
    >
      {/* Etiquetas / Tags no topo estilo Trello */}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-2">
          {tags.map((tag, idx) => {
            const cor = TAG_CORES[idx % TAG_CORES.length]
            return (
              <span
                key={tag}
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${cor.bg} ${cor.text} tracking-wide`}
              >
                {tag}
              </span>
            )
          })}
        </div>
      )}

      {/* Título do Card: Nome do projeto (fallback "Projeto sem nome") + cliente */}
      <div className="mb-1">
        <h3 className="text-sm font-medium text-neutral-800 dark:text-neutral-100 leading-snug line-clamp-2 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
          {pedido.nome_projeto?.trim() || 'Projeto sem nome'}
        </h3>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1 mt-0.5">
          {nomeCliente}
        </p>
      </div>

      {/* Identificador do Pedido e Badge de Prioridade */}
      <div className="flex items-center justify-between gap-1 mt-2 text-xs">
        <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 bg-neutral-100 dark:bg-neutral-700/60 px-1.5 py-0.5 rounded">
          {pedido.pedido_id}
        </span>

        {pedido.prioridade && pedido.prioridade !== 'normal' && (
          <Badge
            variant="outline"
            className={`text-[10px] px-1.5 py-0 h-4 border-0 font-medium ${corPrioridade.bg} ${corPrioridade.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full mr-1 ${corPrioridade.dot}`} />
            {corPrioridade.label}
          </Badge>
        )}
      </div>

      {/* Próxima ação — T-F1-006 (CA-1-010): visível no cartão */}
      {pedido.proxima_acao?.trim() && (
        <p className="mt-1.5 text-[11px] text-blue-700 dark:text-blue-300 line-clamp-1">
          ▸ {pedido.proxima_acao}
        </p>
      )}

      {/* Indicadores de Conteúdo (Checklist, Descrição, Itens, Responsável) */}
      <div className="flex flex-wrap items-center gap-2.5 mt-3 pt-2 border-t border-neutral-100 dark:border-neutral-700/50 text-neutral-500 dark:text-neutral-400 text-xs">
        {temDescricao && (
          <span
            className="flex items-center gap-1 hover:text-neutral-700 dark:hover:text-neutral-200"
            title="Possui descrição"
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </span>
        )}

        {checklist.length > 0 && (
          <span
            className={`flex items-center gap-1 font-medium text-[11px] ${
              concluidos === checklist.length
                ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded'
                : 'hover:text-neutral-700'
            }`}
            title="Itens do checklist"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            <span>
              {concluidos}/{checklist.length}
            </span>
          </span>
        )}

        {produtos.length > 0 && (
          <span className="flex items-center gap-1 text-[11px]" title="Produtos">
            <Package className="h-3.5 w-3.5" />
            <span>{produtos.length}</span>
          </span>
        )}

        {pedido.data_sla && (
          <span
            className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
            title="Prazo"
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>{tempoFormatado(pedido.data_sla)}</span>
          </span>
        )}

        {/* Idade do pedido (CA-1-010) */}
        {idade && (
          <span
            className="flex items-center gap-1 text-[11px] text-neutral-400 dark:text-neutral-500"
            title={`Criado em ${tempoFormatado(pedido.created)}`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>{idade}</span>
          </span>
        )}

        {/* Responsável à direita */}
        {pedido.responsavel_nome ? (
          <div
            className="ml-auto flex items-center gap-1 bg-neutral-100 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 px-1.5 py-0.5 rounded-full text-[10px] font-medium"
            title={`Responsável: ${pedido.responsavel_nome}`}
          >
            <User className="h-3 w-3" />
            <span className="max-w-[70px] truncate">{pedido.responsavel_nome.split(' ')[0]}</span>
          </div>
        ) : (
          <div
            className="ml-auto flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400"
            title="Sem responsável — redistribuir"
          >
            <User className="h-3 w-3" />
            <span>Sem resp.</span>
          </div>
        )}
      </div>
    </div>
  )
}
