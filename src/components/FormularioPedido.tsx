/* Formulário de Pedido/Orçamento — Vendedor
   - Coleta dados mínimos para criar um pedido
   - Salva rascunho automaticamente
   - Valida campos obrigatórios
   - Gera pedido_id único
   - Suporta retomada de rascunho */

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'

// Gerar pedido_id único
function gerarPedidoId(): string {
  const data = new Date()
  const timestamp =
    data.getFullYear().toString().slice(-2) +
    (data.getMonth() + 1).toString().padStart(2, '0') +
    data.getDate().toString().padStart(2, '0')
  const random = Math.random().toString(36).substring(2, 8).toUpperCase()
  return `PED-${timestamp}-${random}`
}

// Estados do pedido
type EstadoPedido = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'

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
  estado: EstadoPedido
  vendedor_id: string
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

interface FormularioPedidoProps {
  pedidoExistente?: Pedido
  onSalvar?: (pedido: Pedido) => void
}

export default function FormularioPedido({ pedidoExistente, onSalvar }: FormularioPedidoProps) {
  const [pedido, setPedido] = useState<Pedido>(() => {
    if (pedidoExistente) return pedidoExistente
    return {
      pedido_id: gerarPedidoId(),
      intencao: '',
      empresa: '',
      contato: '',
      prazo: '',
      produto: '',
      sku: '',
      volumetria: '',
      quantidade: null,
      orcamento: null,
      decisor: '',
      origem: '',
      estado: 'rascunho',
      vendedor_id: pb.authStore.model?.id || '',
    }
  })

  const [salvando, setSalvando] = useState(false)
  const [erros, setErros] = useState<Record<string, string>>({})

  // Validar campos obrigatórios
  function validarCampos(): Record<string, string> {
    const novosErros: Record<string, string> = {}

    if (!pedido.intencao.trim()) novosErros.intencao = 'Intenção é obrigatória'
    if (!pedido.empresa.trim()) novosErros.empresa = 'Empresa é obrigatória'
    if (!pedido.contato.trim()) novosErros.contato = 'Contato é obrigatório'
    if (!pedido.produto.trim()) novosErros.produto = 'Produto é obrigatório'

    return novosErros
  }

  // Determinar estado baseado nos campos
  function determinarEstado(): EstadoPedido {
    const erros = validarCampos()
    if (Object.keys(erros).length === 0) {
      return 'pronto_para_atendimento'
    }
    // Se tem campos obrigatórios faltando, fica pendente
    if (!pedido.intencao || !pedido.empresa || !pedido.contato || !pedido.produto) {
      return 'pendente'
    }
    return 'rascunho'
  }

  // Salvar rascunho
  async function salvarRascunho() {
    setSalvando(true)
    try {
      const dadosParaSalvar = {
        ...pedido,
        estado: 'rascunho',
      }

      if (pedido.id) {
        // Atualizar existente
        await pb.collection('pedidos').update(pedido.id, dadosParaSalvar)
      } else {
        // Criar novo
        const registro = await pb.collection('pedidos').create(dadosParaSalvar)
        setPedido({ ...pedido, id: registro.id })
      }

      toast({
        title: 'Rascunho salvo',
        description: `Pedido ${pedido.pedido_id} salvo como rascunho`,
      })
    } catch (error) {
      toast({
        title: 'Erro ao salvar',
        description: 'Não foi possível salvar o rascunho',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  // Enviar pedido
  async function enviarPedido() {
    const errosValidacao = validarCampos()
    setErros(errosValidacao)

    if (Object.keys(errosValidacao).length > 0) {
      toast({
        title: 'Campos obrigatórios faltando',
        description: 'Preencha todos os campos obrigatórios',
        variant: 'destructive',
      })
      return
    }

    setSalvando(true)
    try {
      const estadoFinal = determinarEstado()
      const dadosParaSalvar = {
        ...pedido,
        estado: estadoFinal,
      }

      if (pedido.id) {
        await pb.collection('pedidos').update(pedido.id, dadosParaSalvar)
      } else {
        const registro = await pb.collection('pedidos').create(dadosParaSalvar)
        setPedido({ ...pedido, id: registro.id })
      }

      toast({
        title: 'Pedido enviado',
        description: `Pedido ${pedido.pedido_id} está ${estadoLabels[estadoFinal].toLowerCase()}`,
      })

      onSalvar?.({ ...pedido, estado: estadoFinal })
    } catch (error) {
      toast({
        title: 'Erro ao enviar',
        description: 'Não foi possível enviar o pedido',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  // Atualizar campo
  function atualizarCampo(campo: keyof Pedido, valor: string | number | null) {
    setPedido((prev) => ({ ...prev, [campo]: valor }))
    // Limpar erro do campo
    if (erros[campo]) {
      setErros((prev) => {
        const novos = { ...prev }
        delete novos[campo]
        return novos
      })
    }
  }

  return (
    <Card className="w-full max-w-2xl mx-auto">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Novo Pedido/Orçamento</CardTitle>
          <div className="flex items-center gap-2">
            <Badge className={estadoColors[pedido.estado]}>{estadoLabels[pedido.estado]}</Badge>
            <span className="text-sm text-muted-foreground">{pedido.pedido_id}</span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Informações da Empresa */}
        <div className="space-y-4">
          <h3 className="text-lg font-semibold">Dados da Empresa</h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="intencao">Intenção *</Label>
              <Input
                id="intencao"
                value={pedido.intencao}
                onChange={(e) => atualizarCampo('intencao', e.target.value)}
                placeholder="Ex: Terceirização cosméticos"
                className={erros.intencao ? 'border-red-500' : ''}
              />
              {erros.intencao && <p className="text-sm text-red-500">{erros.intencao}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="empresa">Empresa *</Label>
              <Input
                id="empresa"
                value={pedido.empresa}
                onChange={(e) => atualizarCampo('empresa', e.target.value)}
                placeholder="Ex: Exemplo LTDA"
                className={erros.empresa ? 'border-red-500' : ''}
              />
              {erros.empresa && <p className="text-sm text-red-500">{erros.empresa}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="contato">Contato *</Label>
              <Input
                id="contato"
                value={pedido.contato}
                onChange={(e) => atualizarCampo('contato', e.target.value)}
                placeholder="Ex: contato@exemplo.com"
                className={erros.contato ? 'border-red-500' : ''}
              />
              {erros.contato && <p className="text-sm text-red-500">{erros.contato}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="decisor">Decisor</Label>
              <Input
                id="decisor"
                value={pedido.decisor}
                onChange={(e) => atualizarCampo('decisor', e.target.value)}
                placeholder="Ex: Diretor comercial"
              />
            </div>
          </div>
        </div>

        {/* Informações do Produto */}
        <div className="space-y-4">
          <h3 className="text-lg font-semibold">Dados do Produto</h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="produto">Produto *</Label>
              <Input
                id="produto"
                value={pedido.produto}
                onChange={(e) => atualizarCampo('produto', e.target.value)}
                placeholder="Ex: Creme hidratante, 500g"
                className={erros.produto ? 'border-red-500' : ''}
              />
              {erros.produto && <p className="text-sm text-red-500">{erros.produto}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="sku">SKU</Label>
              <Input
                id="sku"
                value={pedido.sku}
                onChange={(e) => atualizarCampo('sku', e.target.value)}
                placeholder="Opcional"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="volumetria">Volumetria</Label>
              <Input
                id="volumetria"
                value={pedido.volumetria}
                onChange={(e) => atualizarCampo('volumetria', e.target.value)}
                placeholder="Ex: 500g, 30ml"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="quantidade">Quantidade</Label>
              <Input
                id="quantidade"
                type="number"
                value={pedido.quantidade ?? ''}
                onChange={(e) =>
                  atualizarCampo('quantidade', e.target.value ? Number(e.target.value) : null)
                }
                placeholder="0"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="orcamento">Orçamento (R$)</Label>
              <Input
                id="orcamento"
                type="number"
                value={pedido.orcamento ?? ''}
                onChange={(e) =>
                  atualizarCampo('orcamento', e.target.value ? Number(e.target.value) : null)
                }
                placeholder="0,00"
              />
            </div>
          </div>
        </div>

        {/* Prazo e Origem */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="prazo">Prazo</Label>
            <Input
              id="prazo"
              value={pedido.prazo}
              onChange={(e) => atualizarCampo('prazo', e.target.value)}
              placeholder="Ex: 30 dias"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="origem">Origem</Label>
            <Input
              id="origem"
              value={pedido.origem}
              onChange={(e) => atualizarCampo('origem', e.target.value)}
              placeholder="Ex: Indicação"
            />
          </div>
        </div>

        {/* Ações */}
        <div className="flex gap-3 pt-4">
          <Button variant="outline" onClick={salvarRascunho} disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar Rascunho'}
          </Button>

          <Button onClick={enviarPedido} disabled={salvando}>
            {salvando ? 'Enviando...' : 'Enviar Pedido'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
