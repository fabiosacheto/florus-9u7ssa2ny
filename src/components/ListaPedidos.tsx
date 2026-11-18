/* Lista de Pedidos — Vendedor */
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
import { podeVerTudo } from '@/lib/papeis'

type EstadoPedido = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'
interface Pedido {
  id: string
  pedido_id: string
  razao_social: string
  nome_fantasia: string
  estado: EstadoPedido
  created: string
  updated: string
  nome_projeto?: string
  substituido_por?: string
  pedido_origem?: string
  versao?: number
  // Correção de integridade (18/11/2026): pedidos de teste e ensaio ficam arquivados.
  // Arquivar não apaga: histórico, linhagem e auditoria continuam no banco.
  arquivado?: boolean
  motivo_arquivamento?: string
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
  onAbrirPipe: () => void
}
export default function ListaPedidos({
  onSelecionarPedido,
  onNovoPedido,
  onAbrirPipe,
}: ListaPedidosProps) {
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [filtroEstado, setFiltroEstado] = useState<string>('todos')
  const [carregando, setCarregando] = useState(true)
  async function carregarPedidos() {
    setCarregando(true)
    try {
      const vendedorId = pb.authStore.model?.id
      if (!vendedorId) return
      // Gestor/admin veem todos os pedidos (RLS server-side permite); vendedor só os seus.
      let filtro = podeVerTudo() ? '' : `vendedor_id = "${vendedorId}"`
      if (filtroEstado !== 'todos') {
        filtro = filtro ? `${filtro} && estado = "${filtroEstado}"` : `estado = "${filtroEstado}"`
      }
      const registros = await pb
        .collection('pedidos')
        .getFullList<Pedido>({ filter: filtro, sort: '-updated' })
      // Emenda champion 23/10 (T-F2-007, Parte B): versões substituídas não são
      // dados de negócio — a lista mostra só a versão vigente de cada pedido
      // (mesmo comportamento do Pipe desde a v0.0.65; LIMPEZA-PROVA incluído).
      // Histórico preservado no banco e na auditoria (retenção, D4 do handoff).
      // Correção 18/11/2026: pedidos ARQUIVADOS (teste/ensaio/duplicata) também
      // ficam fora da operação — marcados no banco, nunca apagados.
      setPedidos(registros.filter((r) => !r.substituido_por && !r.arquivado))
    } catch {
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
  function formatarData(data: string) {
    return new Date(data).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  function nomeCliente(p: Pedido) {
    return p.razao_social || p.nome_fantasia || 'Sem cliente'
  }
  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Meus Pedidos</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="default"
              onClick={onAbrirPipe}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              Abrir Quadro Trello (Pipeline)
            </Button>
            <Select value={filtroEstado} onValueChange={setFiltroEstado}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Filtrar por estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                <SelectItem value="rascunho">Rascunho</SelectItem>
                <SelectItem value="pendente">Pendente</SelectItem>
                <SelectItem value="revisao_necessaria">Revisão Necessária</SelectItem>
                <SelectItem value="pronto_para_atendimento">Pronto p/ Atendimento</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={onNovoPedido}>Novo Pedido</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {carregando ? (
          <div className="py-8 text-center text-muted-foreground">Carregando pedidos...</div>
        ) : pedidos.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-muted-foreground">Nenhum pedido encontrado</p>
          </div>
        ) : (
          <div className="space-y-3">
            {pedidos.map((p) => (
              <div
                key={p.id}
                className="flex cursor-pointer items-center justify-between rounded-lg border p-4 transition-colors hover:bg-muted/50"
                onClick={() => onSelecionarPedido(p)}
              >
                <div className="flex-1">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="font-mono text-sm text-muted-foreground">{p.pedido_id}</span>
                    <Badge className={estadoColors[p.estado]}>{estadoLabels[p.estado]}</Badge>
                    {p.substituido_por && (
                      <Badge variant="outline" className="text-xs">
                        Substituído pelo pedido {p.substituido_por}
                      </Badge>
                    )}
                  </div>
                  <p className="font-medium">{nomeCliente(p)}</p>
                  <p className="text-sm text-muted-foreground">
                    {p.nome_projeto?.trim() || 'Projeto sem nome'}
                  </p>
                  {p.pedido_origem && (
                    <p className="text-xs text-muted-foreground">
                      Versão {p.versao ?? 1} do pedido{' '}
                      <span className="font-mono">{p.pedido_origem}</span>
                      {(p.versao ?? 1) > 2 ? ` — original já alterado ${(p.versao ?? 1) - 1}x` : ''}
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    Atualizado: {formatarData(p.updated)}
                  </p>
                </div>
                <Button variant="ghost" size="sm">
                  Abrir
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
