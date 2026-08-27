/* Página Principal — Gestão de Pedidos
   - Tela inicial do vendedor
   - Lista de pedidos existentes
   - Formulário para novo pedido ou edição
   - Gerencia estados de exibição */

import { useState } from 'react'
import FormularioPedido from '@/components/FormularioPedido'
import ListaPedidos from '@/components/ListaPedidos'
import DetalhePedido from '@/components/DetalhePedido'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'

interface Pedido {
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

type Exibicao = 'lista' | 'formulario' | 'detalhe'

export default function Index() {
  const [exibicao, setExibicao] = useState<Exibicao>('lista')
  const [pedidoSelecionado, setPedidoSelecionado] = useState<Pedido | null>(null)

  function handleNovoPedido() {
    setPedidoSelecionado(null)
    setExibicao('formulario')
  }

  function handleSelecionarPedido(pedido: any) {
    setPedidoSelecionado(pedido as Pedido)
    setExibicao('detalhe')
  }

  function handleVerFormulario() {
    setExibicao('formulario')
  }

  function handleVoltar() {
    setPedidoSelecionado(null)
    setExibicao('lista')
  }

  function handleSalvar(pedido: Pedido) {
    // Após salvar, volta para a lista
    setExibicao('lista')
    setPedidoSelecionado(null)
  }

  return (
    <div className="container mx-auto py-8 px-4">
      {exibicao === 'lista' ? (
        <ListaPedidos onSelecionarPedido={handleSelecionarPedido} onNovoPedido={handleNovoPedido} />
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
