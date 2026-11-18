import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  Filter,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trello,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'
import {
  COLUNAS_PADRAO,
  CondicoesMeta,
  EstadoPedido,
  PedidoTrello,
  PrioridadePedido,
  TrelloColuna,
} from '@/types/trello'
import { TrelloColumn } from './TrelloColumn'
import { TrelloCardModal } from './TrelloCardModal'

// Chave para salvar colunas adicionadas e ordem localmente como reforço
const STORAGE_COLUNAS = 'florus_trello_colunas_custom'
const STORAGE_ORDEM = 'florus_trello_cards_ordem'

interface TrelloBoardProps {
  onVoltar?: () => void
  onAbrirFormularioCompleto?: (pedido?: PedidoTrello) => void
  tituloQuadro?: string
}

export function TrelloBoard({
  onVoltar,
  onAbrirFormularioCompleto,
  tituloQuadro = 'Pipeline Comercial Florus',
}: TrelloBoardProps) {
  const [pedidos, setPedidos] = useState<PedidoTrello[]>([])
  const [colunas, setColunas] = useState<TrelloColuna[]>(() => {
    try {
      const salvas = localStorage.getItem(STORAGE_COLUNAS)
      if (salvas) {
        const parsed = JSON.parse(salvas)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch {
      // fallback
    }
    return COLUNAS_PADRAO
  })

  const [carregando, setCarregando] = useState(true)
  const [filtroTexto, setFiltroTexto] = useState('')
  const [filtroPrioridade, setFiltroPrioridade] = useState<string>('todas')
  const [filtroResponsavel, setFiltroResponsavel] = useState<string>('todos')
  const [cardSelecionado, setCardSelecionado] = useState<PedidoTrello | null>(null)
  const [modalAberto, setModalAberto] = useState(false)

  // Drag-and-drop state
  const [cardArrastado, setCardArrastado] = useState<PedidoTrello | null>(null)
  const [targetCardIndex, setTargetCardIndex] = useState<{
    colunaId: string
    index: number
  } | null>(null)

  // Adicionar nova lista
  const [adicionandoLista, setAdicionandoLista] = useState(false)
  const [nomeNovaLista, setNomeNovaLista] = useState('')

  // Carregar pedidos do PocketBase
  async function carregarPedidos() {
    setCarregando(true)
    try {
      const registros = await pb
        .collection('pedidos')
        .getFullList<PedidoTrello>({ sort: '-created' })
      // Versões substituídas não aparecem no Pipe: a versão vigente representa a linhagem.
      // Correção 18/11/2026: pedidos ARQUIVADOS (teste/ensaio/duplicata) ficam fora do
      // quadro operacional — marcados no banco, nunca apagados. Histórico preservado.
      setPedidos(registros.filter((p) => !p.substituido_por && !p.arquivado))
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao carregar pipeline',
        description: 'Não foi possível buscar os registros no PocketBase.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregarPedidos()

    // Configurar realtime se disponível
    let cancelRealtime: (() => void) | null = null
    try {
      pb.collection('pedidos')
        .subscribe('*', (e) => {
          if (e.action === 'create') {
            const novo = e.record as unknown as PedidoTrello
            setPedidos((prev) => [novo, ...prev.filter((p) => p.id !== novo.id)])
          } else if (e.action === 'update') {
            const atualizado = e.record as unknown as PedidoTrello
            if (atualizado.substituido_por) {
              // Acabou de ser substituído por uma nova versão: sai do quadro.
              setPedidos((prev) => prev.filter((p) => p.id !== atualizado.id))
            } else {
              setPedidos((prev) => prev.map((p) => (p.id === atualizado.id ? atualizado : p)))
            }
          } else if (e.action === 'delete') {
            setPedidos((prev) => prev.filter((p) => p.id !== e.record.id))
          }
        })
        .then((unsub) => {
          cancelRealtime = unsub
        })
        .catch(() => {
          // Realtime silencioso caso não conectado
        })
    } catch {
      // Ignora erro de realtime
    }

    return () => {
      if (cancelRealtime) cancelRealtime()
      else
        pb.collection('pedidos')
          .unsubscribe('*')
          .catch(() => {})
    }
  }, [])

  // Responsáveis únicos para filtro
  const listaResponsaveis = useMemo(() => {
    const setResp = new Set<string>()
    pedidos.forEach((p) => {
      if (p.responsavel_nome?.trim()) setResp.add(p.responsavel_nome.trim())
    })
    return Array.from(setResp)
  }, [pedidos])

  // Filtragem dos pedidos
  const pedidosFiltrados = useMemo(() => {
    return pedidos.filter((p) => {
      // Filtro de texto (nome, razao, fantasia, pedido_id, produtos)
      if (filtroTexto.trim()) {
        const termo = filtroTexto.toLowerCase()
        const matchId = p.pedido_id?.toLowerCase().includes(termo)
        const matchRazao = p.razao_social?.toLowerCase().includes(termo)
        const matchFantasia = p.nome_fantasia?.toLowerCase().includes(termo)
        const matchEmpresa = p.empresa?.toLowerCase().includes(termo)
        const matchContato = p.contato_nome?.toLowerCase().includes(termo)
        const matchProjeto = p.nome_projeto?.toLowerCase().includes(termo)
        const matchTags =
          Array.isArray(p.tags) && p.tags.some((t) => t.toLowerCase().includes(termo))
        if (
          !matchId &&
          !matchRazao &&
          !matchFantasia &&
          !matchEmpresa &&
          !matchContato &&
          !matchProjeto &&
          !matchTags
        ) {
          return false
        }
      }

      // Filtro de prioridade
      if (filtroPrioridade !== 'todas') {
        if ((p.prioridade || 'normal') !== filtroPrioridade) return false
      }

      // Filtro de responsável
      if (filtroResponsavel !== 'todos') {
        if (p.responsavel_nome?.trim() !== filtroResponsavel) return false
      }

      return true
    })
  }, [pedidos, filtroTexto, filtroPrioridade, filtroResponsavel])

  // Agrupar pedidos por coluna preservando a ordenação gravada no campo `condicoes.order`
  const pedidosPorColuna = useMemo(() => {
    const mapa: Record<string, PedidoTrello[]> = {}
    colunas.forEach((col) => {
      mapa[col.id] = []
    })

    pedidosFiltrados.forEach((p) => {
      // Determina a qual coluna o cartão pertence
      // 1. Se tem customListId em condicoes
      const customCol = p.condicoes?.customListId
      if (customCol && mapa[customCol]) {
        mapa[customCol].push(p)
        return
      }

      // 2. Mapeia pelo estado padrão
      if (mapa[p.estado]) {
        mapa[p.estado].push(p)
      } else {
        // Fallback para rascunho
        if (mapa['rascunho']) mapa['rascunho'].push(p)
        else if (colunas[0]) mapa[colunas[0].id]?.push(p)
      }
    })

    // Ordena cada coluna de acordo com condicoes.order (ou created caso não haja)
    Object.keys(mapa).forEach((colId) => {
      mapa[colId].sort((a, b) => {
        const orderA = a.condicoes?.order
        const orderB = b.condicoes?.order

        if (orderA !== undefined && orderB !== undefined) {
          return orderA - orderB
        }
        if (orderA !== undefined) return -1
        if (orderB !== undefined) return 1

        // Ordenação decrescente de criação como fallback
        return new Date(b.created).getTime() - new Date(a.created).getTime()
      })
    })

    return mapa
  }, [pedidosFiltrados, colunas])

  // ================= DRAG AND DROP =================
  function handleIniciarArrastoCard(e: React.DragEvent, pedido: PedidoTrello) {
    setCardArrastado(pedido)
    e.dataTransfer.setData('text/plain', pedido.id)
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleArrastarSobreColuna(e: React.DragEvent, _colunaId: string) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }

  function handleArrastarSobreCard(e: React.DragEvent, cardIndex: number) {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (cardArrastado) {
      // Destino do hover
    }
  }

  // Soltar diretamente na coluna (ex: quando solta no espaço vazio ou rodapé)
  async function handleSoltarNaColuna(e: React.DragEvent, colunaDestinoId: string) {
    e.preventDefault()
    e.stopPropagation()
    setTargetCardIndex(null)

    if (!cardArrastado) return
    const card = cardArrastado
    setCardArrastado(null)

    const ehPadrao = [
      'rascunho',
      'pendente',
      'revisao_necessaria',
      'pronto_para_atendimento',
    ].includes(colunaDestinoId)
    const novoEstado: EstadoPedido = ehPadrao ? (colunaDestinoId as EstadoPedido) : card.estado

    // Calcula a nova ordem no final da coluna
    const cardsNaColuna = pedidosPorColuna[colunaDestinoId] || []
    const cardsSemOProprio = cardsNaColuna.filter((p) => p.id !== card.id)
    const maiorOrder = cardsSemOProprio.reduce(
      (acc, p) => Math.max(acc, p.condicoes?.order ?? 0),
      0,
    )
    const novaOrdem = maiorOrder + 1000

    const novasCondicoes: CondicoesMeta = {
      ...(card.condicoes || {}),
      order: novaOrdem,
      customListId: ehPadrao ? undefined : colunaDestinoId,
    }

    // Atualização otimista local
    setPedidos((prev) =>
      prev.map((p) =>
        p.id === card.id
          ? {
              ...p,
              estado: novoEstado,
              condicoes: novasCondicoes,
            }
          : p,
      ),
    )

    try {
      await pb.collection('pedidos').update(card.id, {
        estado: novoEstado,
        condicoes: novasCondicoes,
      })
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao mover cartão',
        description: 'Não foi possível salvar o novo estado no servidor.',
        variant: 'destructive',
      })
      carregarPedidos()
    }
  }

  // Soltar sobre um cartão específico (reordenação exata na lista)
  async function handleSoltarNoCard(
    e: React.DragEvent,
    colunaDestinoId: string,
    indiceDestino: number,
  ) {
    e.preventDefault()
    e.stopPropagation()
    setTargetCardIndex(null)

    if (!cardArrastado) return
    const card = cardArrastado
    setCardArrastado(null)

    const ehPadrao = [
      'rascunho',
      'pendente',
      'revisao_necessaria',
      'pronto_para_atendimento',
    ].includes(colunaDestinoId)
    const novoEstado: EstadoPedido = ehPadrao ? (colunaDestinoId as EstadoPedido) : card.estado

    // Lista atual de cards na coluna destino
    const cardsAtuais = [...(pedidosPorColuna[colunaDestinoId] || [])]
    const cardsSemOProprio = cardsAtuais.filter((p) => p.id !== card.id)

    // Inserir no índice de destino
    const novoArray = [...cardsSemOProprio]
    novoArray.splice(indiceDestino, 0, card)

    // Recalcular ordens relativas de todos os itens dessa coluna para consistência
    const batchUpdates: Promise<unknown>[] = []
    const novosPedidosMap = new Map<string, PedidoTrello>()

    novoArray.forEach((p, idx) => {
      const order = (idx + 1) * 1000
      const conds: CondicoesMeta = {
        ...(p.condicoes || {}),
        order,
        customListId: ehPadrao ? undefined : colunaDestinoId,
      }
      const est = p.id === card.id ? novoEstado : p.estado

      novosPedidosMap.set(p.id, {
        ...p,
        estado: est,
        condicoes: conds,
      })

      // Grava no banco se mudou
      if (p.id === card.id || p.condicoes?.order !== order) {
        batchUpdates.push(
          pb.collection('pedidos').update(p.id, {
            estado: est,
            condicoes: conds,
          }),
        )
      }
    })

    // Otimista
    setPedidos((prev) =>
      prev.map((p) => (novosPedidosMap.has(p.id) ? novosPedidosMap.get(p.id)! : p)),
    )

    try {
      await Promise.all(batchUpdates)
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao reordenar',
        description: 'Não foi possível sincronizar a nova ordem.',
        variant: 'destructive',
      })
      carregarPedidos()
    }
  }

  // ================= CRIAÇÃO RÁPIDA DE CARTÃO NO TRELLO =================
  async function handleCriarCardRapido(colunaId: string, nomeCliente: string) {
    try {
      const hoje = new Date()
      const y = hoje.getFullYear()
      const m = String(hoje.getMonth() + 1).padStart(2, '0')
      const dia = String(hoje.getDate()).padStart(2, '0')
      const prefixo = `${y}${m}${dia}-`
      const randSeq = String(Math.floor(1000 + Math.random() * 9000))
      const pedidoId = `${prefixo}${randSeq}`

      const ehPadrao = [
        'rascunho',
        'pendente',
        'revisao_necessaria',
        'pronto_para_atendimento',
      ].includes(colunaId)
      const estadoFinal: EstadoPedido = ehPadrao ? (colunaId as EstadoPedido) : 'rascunho'

      const cardsNaColuna = pedidosPorColuna[colunaId] || []
      const maiorOrder = cardsNaColuna.reduce((acc, p) => Math.max(acc, p.condicoes?.order ?? 0), 0)
      const condicoes: CondicoesMeta = {
        order: maiorOrder + 1000,
        customListId: ehPadrao ? undefined : colunaId,
        descricao: '',
        checklist: [],
      }

      const novoRegistro = {
        pedido_id: pedidoId,
        intencao: 'pedido de orçamento',
        empresa: nomeCliente,
        razao_social: nomeCliente,
        nome_fantasia: nomeCliente,
        contato: 'A definir',
        contato_nome: 'A definir',
        produto: 'A definir',
        estado: estadoFinal,
        vendedor_id: pb.authStore.model?.id || '',
        condicoes,
        tags: [],
        prioridade: 'normal',
      }

      const criado = await pb.collection('pedidos').create<PedidoTrello>(novoRegistro)
      setPedidos((prev) => [criado, ...prev])
      toast({
        title: 'Cartão adicionado',
        description: `Cartão "${nomeCliente}" criado na lista.`,
      })
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao criar cartão',
        description: 'Verifique se você está autenticado.',
        variant: 'destructive',
      })
    }
  }

  // ================= ADICIONAR NOVA LISTA =================
  function handleAdicionarNovaLista() {
    if (!nomeNovaLista.trim()) return
    const id = `col-${Date.now()}`
    const nova: TrelloColuna = {
      id,
      titulo: nomeNovaLista.trim(),
    }
    const novasColunas = [...colunas, nova]
    setColunas(novasColunas)
    try {
      localStorage.setItem(STORAGE_COLUNAS, JSON.stringify(novasColunas))
    } catch {
      //
    }
    setNomeNovaLista('')
    setAdicionandoLista(false)
    toast({
      title: 'Nova lista criada',
      description: `Lista "${nova.titulo}" pronta para uso.`,
    })
  }

  function handleRemoverLista(colunaId: string) {
    if (
      ['rascunho', 'pendente', 'revisao_necessaria', 'pronto_para_atendimento'].includes(colunaId)
    ) {
      toast({
        title: 'Ação não permitida',
        description: 'As listas de fluxo padrão do sistema não podem ser removidas.',
        variant: 'destructive',
      })
      return
    }

    if (
      window.confirm('Deseja remover esta lista? Os cartões dela voltarão para a primeira lista.')
    ) {
      const novasColunas = colunas.filter((c) => c.id !== colunaId)
      setColunas(novasColunas)
      try {
        localStorage.setItem(STORAGE_COLUNAS, JSON.stringify(novasColunas))
      } catch {
        //
      }
    }
  }

  // Salvar alterações vindas do modal
  async function handleSalvarModal(atualizado: PedidoTrello) {
    // motivo_ultima_acao é só transporte para o body — não fica no estado local
    const { motivo_ultima_acao, ...paraEstado } = atualizado
    setPedidos((prev) => prev.map((p) => (p.id === paraEstado.id ? paraEstado : p)))
    setCardSelecionado(paraEstado)

    try {
      // T-F1-006: motivo viaja no body para o hook de auditoria registrar
      // junto com ator e antes→depois (CA-1-011).
      const corpo: Record<string, unknown> = {
        razao_social: atualizado.razao_social,
        empresa: atualizado.empresa,
        nome_fantasia: atualizado.nome_fantasia,
        estado: atualizado.estado,
        prioridade: atualizado.prioridade,
        responsavel_nome: atualizado.responsavel_nome,
        responsavel_id: atualizado.responsavel_id || '',
        proxima_acao: atualizado.proxima_acao,
        tags: atualizado.tags,
        condicoes: atualizado.condicoes,
      }
      if (atualizado.motivo_ultima_acao) {
        corpo.motivo = atualizado.motivo_ultima_acao
      }
      await pb.collection('pedidos').update(atualizado.id, corpo)
      toast({
        title: 'Cartão atualizado',
        description: 'Alterações salvas com sucesso.',
      })
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao salvar',
        description: 'Não foi possível salvar alterações no servidor.',
        variant: 'destructive',
      })
      carregarPedidos()
    }
  }

  async function handleExcluirModal(pedidoId: string) {
    setPedidos((prev) => prev.filter((p) => p.id !== pedidoId))
    try {
      await pb.collection('pedidos').delete(pedidoId)
      toast({
        title: 'Cartão excluído',
        description: 'O pedido foi removido da pipeline.',
      })
    } catch (err) {
      console.error(err)
      toast({
        title: 'Erro ao excluir',
        description: 'Não foi possível excluir o registro.',
        variant: 'destructive',
      })
      carregarPedidos()
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-65px)] w-full overflow-hidden bg-gradient-to-br from-[#0079bf] via-[#005a8f] to-[#026aa7] dark:from-[#0f172a] dark:via-[#1e293b] dark:to-[#0f172a]">
      {/* Top Header do Board estilo Trello */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-black/25 backdrop-blur-md border-b border-white/10 text-white select-none z-10">
        <div className="flex items-center gap-3">
          {onVoltar && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onVoltar}
              className="h-8 px-2.5 text-white/90 hover:text-white hover:bg-white/20 -ml-1 text-xs"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Lista de Pedidos
            </Button>
          )}

          <div className="flex items-center gap-2">
            <Trello className="h-5 w-5 text-white/90" />
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white drop-shadow-sm">
              {tituloQuadro}
            </h1>
            <Badge className="bg-white/20 hover:bg-white/30 text-white border-0 text-[11px] font-normal hidden sm:inline-flex">
              {pedidosFiltrados.length} {pedidosFiltrados.length === 1 ? 'cartão' : 'cartões'}
            </Badge>
          </div>
        </div>

        {/* Barra de Filtros e Ações estilo Trello */}
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {/* Busca rápida */}
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-white/60" />
            <Input
              value={filtroTexto}
              onChange={(e) => setFiltroTexto(e.target.value)}
              placeholder="Filtrar cartões..."
              className="h-8 pl-8 pr-7 text-xs bg-white/20 hover:bg-white/30 focus:bg-white text-white focus:text-neutral-900 placeholder:text-white/70 focus:placeholder:text-neutral-400 border-0 rounded-md w-36 sm:w-52 transition-all"
            />
            {filtroTexto && (
              <button
                type="button"
                onClick={() => setFiltroTexto('')}
                className="absolute right-2 top-2 text-white/70 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filtro Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-white bg-white/20 hover:bg-white/30 border-0"
              >
                <Filter className="h-3.5 w-3.5 mr-1.5" />
                <span>Filtros</span>
                {(filtroPrioridade !== 'todas' || filtroResponsavel !== 'todos') && (
                  <span className="ml-1.5 h-2 w-2 rounded-full bg-amber-400" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 text-xs">
              <DropdownMenuLabel>Filtrar por Prioridade</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={filtroPrioridade === 'todas'}
                onCheckedChange={() => setFiltroPrioridade('todas')}
              >
                Todas as prioridades
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={filtroPrioridade === 'urgente'}
                onCheckedChange={() => setFiltroPrioridade('urgente')}
              >
                Urgente
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={filtroPrioridade === 'alta'}
                onCheckedChange={() => setFiltroPrioridade('alta')}
              >
                Alta
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={filtroPrioridade === 'normal'}
                onCheckedChange={() => setFiltroPrioridade('normal')}
              >
                Normal
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={filtroPrioridade === 'baixa'}
                onCheckedChange={() => setFiltroPrioridade('baixa')}
              >
                Baixa
              </DropdownMenuCheckboxItem>

              {listaResponsaveis.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Filtrar por Responsável</DropdownMenuLabel>
                  <DropdownMenuCheckboxItem
                    checked={filtroResponsavel === 'todos'}
                    onCheckedChange={() => setFiltroResponsavel('todos')}
                  >
                    Todos os responsáveis
                  </DropdownMenuCheckboxItem>
                  {listaResponsaveis.map((resp) => (
                    <DropdownMenuCheckboxItem
                      key={resp}
                      checked={filtroResponsavel === resp}
                      onCheckedChange={() => setFiltroResponsavel(resp)}
                    >
                      {resp}
                    </DropdownMenuCheckboxItem>
                  ))}
                </>
              )}

              {(filtroPrioridade !== 'todas' || filtroResponsavel !== 'todos') && (
                <>
                  <DropdownMenuSeparator />
                  <div className="p-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full h-7 text-xs text-neutral-600 justify-center"
                      onClick={() => {
                        setFiltroPrioridade('todas')
                        setFiltroResponsavel('todos')
                      }}
                    >
                      Limpar filtros
                    </Button>
                  </div>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Botão Novo Pedido Completo */}
          {onAbrirFormularioCompleto && (
            <Button
              size="sm"
              className="h-8 text-xs bg-white text-blue-900 hover:bg-neutral-100 font-semibold shadow-sm"
              onClick={() => onAbrirFormularioCompleto()}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Novo Pedido
            </Button>
          )}

          {/* Botão Atualizar */}
          <Button
            variant="ghost"
            size="icon"
            onClick={carregarPedidos}
            disabled={carregando}
            className="h-8 w-8 text-white hover:bg-white/20"
            title="Atualizar quadro"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${carregando ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Área das Listas Trello com Scroll Horizontal Nativo e Suave */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 select-none">
        <div className="flex items-start gap-3.5 h-full min-w-max pb-2">
          {colunas.map((coluna) => (
            <TrelloColumn
              key={coluna.id}
              coluna={coluna}
              pedidos={pedidosPorColuna[coluna.id] || []}
              aoClicarCard={(pedido) => {
                setCardSelecionado(pedido)
                setModalAberto(true)
              }}
              aoIniciarArrastoCard={handleIniciarArrastoCard}
              aoArrastarSobreColuna={handleArrastarSobreColuna}
              aoSoltarNaColuna={handleSoltarNaColuna}
              aoArrastarSobreCard={handleArrastarSobreCard}
              aoSoltarNoCard={handleSoltarNoCard}
              cardSendoArrastado={cardArrastado}
              targetCardIndex={targetCardIndex}
              aoCriarCardRapido={handleCriarCardRapido}
              aoExcluirColuna={
                !['rascunho', 'pendente', 'revisao_necessaria', 'pronto_para_atendimento'].includes(
                  coluna.id,
                )
                  ? handleRemoverLista
                  : undefined
              }
            />
          ))}

          {/* Coluna "+ Adicionar outra lista" estilo Trello */}
          <div className="w-72 sm:w-80 flex-shrink-0">
            {adicionandoLista ? (
              <div className="bg-[#ebecf0] dark:bg-neutral-900 rounded-xl p-3 shadow-md border border-neutral-300 dark:border-neutral-700 space-y-2">
                <Input
                  value={nomeNovaLista}
                  onChange={(e) => setNomeNovaLista(e.target.value)}
                  placeholder="Insira o título da lista..."
                  className="text-xs bg-white dark:bg-neutral-800"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAdicionarNovaLista()
                    else if (e.key === 'Escape') setAdicionandoLista(false)
                  }}
                />
                <div className="flex items-center gap-1.5 pt-1">
                  <Button
                    size="sm"
                    className="h-7 text-xs bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    onClick={handleAdicionarNovaLista}
                    disabled={!nomeNovaLista.trim()}
                  >
                    Adicionar lista
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-neutral-500 hover:text-neutral-800"
                    onClick={() => setAdicionandoLista(false)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAdicionandoLista(true)}
                className="flex items-center gap-2 w-full px-4 py-3 rounded-xl bg-white/20 hover:bg-white/30 text-white font-medium text-xs backdrop-blur-sm transition-all text-left shadow-sm border border-white/10"
              >
                <Plus className="h-4 w-4" />
                <span>Adicionar outra lista</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Modal de Detalhes do Cartão Estilo Trello */}
      <TrelloCardModal
        pedido={cardSelecionado}
        aberto={modalAberto}
        onFechar={() => {
          setModalAberto(false)
          setCardSelecionado(null)
        }}
        onSalvar={handleSalvarModal}
        onExcluir={handleExcluirModal}
        onAbrirFormularioCompleto={onAbrirFormularioCompleto}
      />
    </div>
  )
}
