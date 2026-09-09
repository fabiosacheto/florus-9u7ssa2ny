import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AlertCircle, ArrowLeft, RefreshCw } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'

type Estado = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'
type Filtro = Estado | 'todos'

type PedidoPipe = {
  id: string
  pedido_id: string
  razao_social?: string
  nome_fantasia?: string
  estado: Estado
  created: string
  updated: string
  equipe?: string
  responsavel_nome?: string
  prioridade?: string
  proxima_acao?: string
  integracao_status?: string
  tags?: string[]
}

const estadoLabels: Record<Estado, string> = {
  rascunho: 'Rascunho',
  pendente: 'Pendente',
  revisao_necessaria: 'Revisão necessária',
  pronto_para_atendimento: 'Pronto para atendimento',
}

const estadoColors: Record<Estado, string> = {
  rascunho: 'bg-gray-100 text-gray-800',
  pendente: 'bg-yellow-100 text-yellow-800',
  revisao_necessaria: 'bg-orange-100 text-orange-800',
  pronto_para_atendimento: 'bg-green-100 text-green-800',
}

function nomeCliente(pedido: PedidoPipe) {
  return pedido.razao_social || pedido.nome_fantasia || 'Cliente sem razão social'
}

function idadeEmHoras(data: string) {
  const inicio = new Date(data).getTime()
  if (Number.isNaN(inicio)) return '—'
  const horas = Math.max(0, Math.floor((Date.now() - inicio) / 3600000))
  return horas < 24 ? `${horas}h` : `${Math.floor(horas / 24)}d ${horas % 24}h`
}

interface PipeDashboardProps {
  onVoltar: () => void
}

export default function PipeDashboard({ onVoltar }: PipeDashboardProps) {
  const [pedidos, setPedidos] = useState<PedidoPipe[]>([])
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [carregando, setCarregando] = useState(true)
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null)

  async function carregar() {
    setCarregando(true)
    try {
      const registros = await pb.collection('pedidos').getFullList<PedidoPipe>({ sort: '-updated' })
      setPedidos(registros)
      setAtualizadoEm(new Date())
    } catch {
      toast({
        title: 'Não foi possível carregar a pipe',
        description: 'Verifique o acesso ao PocketBase.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
  }, [])

  const visiveis = useMemo(
    () => (filtro === 'todos' ? pedidos : pedidos.filter((pedido) => pedido.estado === filtro)),
    [filtro, pedidos],
  )

  const contagem = useMemo(
    () =>
      pedidos.reduce<Record<string, number>>((acc, pedido) => {
        acc[pedido.estado] = (acc[pedido.estado] || 0) + 1
        return acc
      }, {}),
    [pedidos],
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button variant="ghost" onClick={onVoltar} className="-ml-3 mb-2">
            <ArrowLeft className="mr-2 h-4 w-4" /> Voltar para pedidos
          </Button>
          <h1 className="text-2xl font-semibold">Pipe comercial</h1>
          <p className="text-sm text-muted-foreground">
            Pedidos, pendências, responsáveis e próxima ação.
          </p>
        </div>
        <Button variant="outline" onClick={carregar} disabled={carregando}>
          <RefreshCw className={`mr-2 h-4 w-4 ${carregando ? 'animate-spin' : ''}`} /> Atualizar
        </Button>
      </div>

      <Card className="border-blue-200 bg-blue-50/50">
        <CardContent className="flex gap-3 p-4 text-sm text-blue-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Integração DataCrazy:</strong> esta visão usa a fonte local de pedidos. O envio
            à API fica pendente até a configuração segura da chave, pipeline, estágios, tags e
            atendentes da conta Florus.
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Total</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{pedidos.length}</CardContent>
        </Card>
        {(Object.keys(estadoLabels) as Estado[]).map((estado) => (
          <Card key={estado}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">{estadoLabels[estado]}</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-semibold">{contagem[estado] || 0}</CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Fila operacional</CardTitle>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              Atualizado: {atualizadoEm?.toLocaleTimeString('pt-BR') || '—'}
            </span>
            <Select value={filtro} onValueChange={(valor) => setFiltro(valor as Filtro)}>
              <SelectTrigger className="w-[220px]">
                <SelectValue placeholder="Filtrar por estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os estados</SelectItem>
                {(Object.keys(estadoLabels) as Estado[]).map((estado) => (
                  <SelectItem key={estado} value={estado}>
                    {estadoLabels[estado]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {carregando ? (
            <p className="py-8 text-center text-muted-foreground">Carregando pipe...</p>
          ) : visiveis.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">Nenhum pedido neste filtro.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="px-3 py-3">Pedido / cliente</th>
                    <th className="px-3 py-3">Estado</th>
                    <th className="px-3 py-3">Equipe / responsável</th>
                    <th className="px-3 py-3">Idade</th>
                    <th className="px-3 py-3">Próxima ação</th>
                    <th className="px-3 py-3">Integração</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((pedido) => (
                    <tr key={pedido.id} className="border-b last:border-0">
                      <td className="px-3 py-3">
                        <div className="font-mono text-xs text-muted-foreground">
                          {pedido.pedido_id}
                        </div>
                        <div className="font-medium">{nomeCliente(pedido)}</div>
                      </td>
                      <td className="px-3 py-3">
                        <Badge className={estadoColors[pedido.estado]}>
                          {estadoLabels[pedido.estado]}
                        </Badge>
                      </td>
                      <td className="px-3 py-3">
                        {pedido.equipe || 'Pendente de atribuição'}
                        <div className="text-xs text-muted-foreground">
                          {pedido.responsavel_nome || 'Sem responsável'}
                        </div>
                      </td>
                      <td className="px-3 py-3">{idadeEmHoras(pedido.created)}</td>
                      <td className="max-w-[220px] px-3 py-3">
                        {pedido.proxima_acao || 'Definir próxima ação'}
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant="outline">{pedido.integracao_status || 'Pendente'}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
