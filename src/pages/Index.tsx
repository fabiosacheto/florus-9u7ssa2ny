/* Página Principal — Gestão de Pedidos e Pipe */
import { useState } from 'react'
import FormularioPedido from '@/components/FormularioPedido'
import ListaPedidos from '@/components/ListaPedidos'
import DetalhePedido from '@/components/DetalhePedido'
import PipeDashboard from '@/components/PipeDashboard'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'

type Pedido = {
  id?: string
  pedido_id: string
  intencao: string
  empresa: string
  contato: string
  prazo: string
  produto: string
  sku: string
  volumetria: string
  quantidade: number | null
  orcamento: number | null
  decisor: string
  origem: string
  estado: 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'
  vendedor_id: string
}

type Exibicao = 'lista' | 'formulario' | 'detalhe' | 'pipe'

export default function Index() {
  const [exibicao, setExibicao] = useState<Exibicao>('lista')
  const [pedidoSelecionado, setPedidoSelecionado] = useState<Pedido | null>(null)

  function handleNovoPedido() {
    setPedidoSelecionado(null)
    setExibicao('formulario')
  }

  function handleSelecionarPedido(pedido: Pedido) {
    setPedidoSelecionado(pedido)
    setExibicao('detalhe')
  }

  function handleVerFormulario() {
    setExibicao('formulario')
  }
  function handleVoltar() {
    setPedidoSelecionado(null)
    setExibicao('lista')
  }
  function handleSalvar() {
    setExibicao('lista')
    setPedidoSelecionado(null)
  }

  if (exibicao === 'pipe') {
    return (
      <div className="container mx-auto px-4 py-8">
        <PipeDashboard onVoltar={handleVoltar} />
      </div>
    )
  }

  return (
    <div className="container mx-auto px-4 py-8">
      {exibicao === 'lista' ? (
        <ListaPedidos
          onSelecionarPedido={handleSelecionarPedido}
          onNovoPedido={handleNovoPedido}
          onAbrirPipe={() => setExibicao('pipe')}
        />
      ) : exibicao === 'detalhe' && pedidoSelecionado ? (
        <div className="space-y-4">
          <Button variant="ghost" onClick={handleVoltar} className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Voltar para Lista
          </Button>
          <DetalhePedido pedido={pedidoSelecionado} onEditar={handleVerFormulario} />
        </div>
      ) : (
        <div className="space-y-4">
          <Button variant="ghost" onClick={handleVoltar} className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Voltar para Lista
          </Button>
          <FormularioPedido
            pedidoExistente={pedidoSelecionado || undefined}
            onSalvar={handleSalvar}
          />
        </div>
      )}
    </div>
  )
}
