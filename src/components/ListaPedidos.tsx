/* Lista de Pedidos — Vendedor
   - Lista todos os pedidos do vendedor logado
   - Permite filtrar por estado
   - Permite selecionar para editar
   - Mostra pedido_id, empresa, estado e timestamps */

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'

type EstadoPedido = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'

interface Pedido {
  id: string
  pedido_id: string
  empresa: string
  estado: EstadoPedido
  created: string
  updated: string
}

const estadoLabels: Record<EstadoPedido, string> = {
  rascunho: 'Rascunho',
  pendente: 'Pendente',
  revisao_necessaria: 'Revisão Necessária',
  pronto_para_atendimento: 'Pronto para Atendimento',
}

const estadoColors: Record<EstadoPedido, string> = {
  rascunho: 'bg-gray-100 text-gray-800',
  pendente: 'bg-yellow-100 text-yellow-800',
  revisao_necessaria: 'bg-orange-100 text-orange-800',
  pronto_para_atendimento: 'bg-green-100 text-green-800',
}

interface ListaPedidosProps {
  onSelecionarPedido: (pedido: Pedido) => void
  onNovoPedido: () => void
}

export default function ListaPedidos({ onSelecionarPedido, onNovoPedido }: ListaPedidosProps) {
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [filtroEstado, setFiltroEstado] = useState<string>('todos')
  const [carregando, setCarregando] = useState(true)

  // Carregar pedidos do vendedor
  async function carregarPedidos() {
    setCarregando(true)
    try {
      const vendedorId = pb.authStore.model?.id
      if (!vendedorId) return

      let filtro = `vendedor_id = "${vendedorId}"`
      if (filtroEstado !== 'todos') {
        filtro += ` && estado = "${filtroEstado}"`
      }

      const registros = await pb.collection('pedidos').getFullList({
        filter: filtro,
        sort: '-updated',
      })

      setPedidos(registros)
    } catch (error) {
      toast({
        title: 'Erro ao carregar pedidos',
        description: 'Não foi possível listar os pedidos',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregarPedidos()
  }, [filtroEstado])

  // Formatar data
  function formatarData(data: string): string {
    return new Date(data).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Meus Pedidos</CardTitle>
          <div className="flex items-center gap-3">
            <Select value={filtroEstado} onValueChange={setFiltroEstado}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Filtrar por estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                <SelectItem value="rascunho">Rascunho</SelectItem>
                <SelectItem value="pendente">Pendente</SelectItem>
                <SelectItem value="revisao_necessaria">Revisão Necessária</SelectItem>
                <SelectItem value="pronto_para_atendimento">Pronto para Atendimento</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={onNovoPedido}>Novo Pedido</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {carregando ? (
          <div className="text-center py-8 text-muted-foreground">Carregando pedidos...</div>
        ) : pedidos.length === 0 ? (
          <div className="text-center py-8">
            <p className="text-muted-foreground mb-4">Nenhum pedido encontrado</p>
            <Button onClick={onNovoPedido}>Criar Primeiro Pedido</Button>
          </div>
        ) : (
          <div className="space-y-3">
            {pedidos.map((pedido) => (
              <div
                key={pedido.id}
                className="flex items-center justify-between p-4 border rounded-lg hover:bg-muted/50 cursor-pointer transition-colors"
                onClick={() => onSelecionarPedido(pedido)}
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-mono text-sm text-muted-foreground">
                      {pedido.pedido_id}
                    </span>
                    <Badge className={estadoColors[pedido.estado]}>
                      {estadoLabels[pedido.estado]}
                    </Badge>
                  </div>
                  <p className="font-medium">{pedido.empresa}</p>
                  <p className="text-sm text-muted-foreground">
                    Atualizado: {formatarData(pedido.updated)}
                  </p>
                </div>
                <Button variant="ghost" size="sm">
                  Editar
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
