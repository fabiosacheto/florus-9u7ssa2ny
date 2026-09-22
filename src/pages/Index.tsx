/* Página Principal — Gestão de Pedidos e Pipe */
import { useState } from 'react'
import FormularioPedido from '@/components/FormularioPedido'
import ListaPedidos from '@/components/ListaPedidos'
import DetalhePedido from '@/components/DetalhePedido'
import PipeDashboard from '@/components/PipeDashboard'
import UsuariosAcessos from '@/components/UsuariosAcessos'
import { Button } from '@/components/ui/button'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import { podeGerenciarUsuarios } from '@/lib/papeis'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PedidoGenerico = any

type Exibicao = 'lista' | 'formulario' | 'detalhe' | 'pipe' | 'usuarios'

export default function Index() {
  const [exibicao, setExibicao] = useState<Exibicao>('pipe')
  const [pedidoSelecionado, setPedidoSelecionado] = useState<PedidoGenerico | null>(null)

  function handleNovoPedido() {
    setPedidoSelecionado(null)
    setExibicao('formulario')
  }

  function handleSelecionarPedido(pedido: PedidoGenerico) {
    setPedidoSelecionado(pedido)
    setExibicao('detalhe')
  }

  function handleVerFormulario() {
    setExibicao('formulario')
  }
  function handleVoltar() {
    setPedidoSelecionado(null)
    setExibicao('pipe')
  }
  function handleSalvar() {
    setExibicao('pipe')
    setPedidoSelecionado(null)
  }

  if (exibicao === 'pipe') {
    return (
      <PipeDashboard
        onVoltar={() => setExibicao('lista')}
        onAbrirFormularioCompleto={(p) => {
          setPedidoSelecionado(p || null)
          setExibicao('formulario')
        }}
      />
    )
  }

  if (exibicao === 'usuarios') {
    return (
      <div className="flex-1 overflow-y-auto bg-neutral-50 dark:bg-neutral-950 p-4 sm:p-6">
        <div className="container mx-auto max-w-6xl">
          <Button variant="ghost" onClick={handleVoltar} className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Voltar para a Pipeline
          </Button>
          <UsuariosAcessos onVoltar={handleVoltar} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto bg-neutral-50 dark:bg-neutral-950 p-4 sm:p-6">
      <div className="container mx-auto max-w-6xl">
        {exibicao === 'lista' ? (
          <div className="space-y-4">
            {podeGerenciarUsuarios() && (
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => setExibicao('usuarios')}>
                  <ShieldCheck className="mr-2 h-4 w-4" />
                  Usuários e Acessos
                </Button>
              </div>
            )}
            <ListaPedidos
              onSelecionarPedido={handleSelecionarPedido}
              onNovoPedido={handleNovoPedido}
              onAbrirPipe={() => setExibicao('pipe')}
            />
          </div>
        ) : exibicao === 'detalhe' && pedidoSelecionado ? (
          <div className="space-y-4">
            <Button variant="ghost" onClick={handleVoltar} className="mb-4">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Voltar para a Pipeline
            </Button>
            <DetalhePedido pedido={pedidoSelecionado} onEditar={handleVerFormulario} />
          </div>
        ) : (
          <div className="space-y-4">
            <Button variant="ghost" onClick={handleVoltar} className="mb-4">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Voltar para a Pipeline
            </Button>
            <FormularioPedido
              pedidoExistente={pedidoSelecionado || undefined}
              onSalvar={handleSalvar}
            />
          </div>
        )}
      </div>
    </div>
  )
}
