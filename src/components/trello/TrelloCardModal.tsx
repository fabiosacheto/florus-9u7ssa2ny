import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  AlignLeft,
  Calendar,
  CheckSquare,
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  Package,
  Phone,
  Plus,
  Tag,
  Trash2,
  User,
  X,
} from 'lucide-react'
import {
  COLUNAS_PADRAO,
  CORES_PRIORIDADE,
  CondicoesMeta,
  EstadoPedido,
  PedidoTrello,
  PrioridadePedido,
  TAG_CORES,
} from '@/types/trello'
import { IntegracaoSimulada } from './IntegracaoSimulada'
import pb from '@/lib/pocketbase/client'
import { podeTrocarResponsavel } from '@/lib/papeis'
import { toast } from '@/components/ui/use-toast'

interface TrelloCardModalProps {
  pedido: PedidoTrello | null
  aberto: boolean
  onFechar: () => void
  onSalvar: (pedidoAtualizado: PedidoTrello) => Promise<void>
  onExcluir?: (pedidoId: string) => Promise<void>
  onAbrirFormularioCompleto?: (pedido: PedidoTrello) => void
}

export function TrelloCardModal({
  pedido,
  aberto,
  onFechar,
  onSalvar,
  onExcluir,
  onAbrirFormularioCompleto,
}: TrelloCardModalProps) {
  const [editandoTitulo, setEditandoTitulo] = useState(false)
  const [titulo, setTitulo] = useState('')
  const [nomeFantasia, setNomeFantasia] = useState('')
  const [estado, setEstado] = useState<EstadoPedido>('rascunho')
  const [prioridade, setPrioridade] = useState<PrioridadePedido>('normal')
  const [responsavelNome, setResponsavelNome] = useState('')
  const [responsavelId, setResponsavelId] = useState('')
  const [proximaAcao, setProximaAcao] = useState('')
  // T-F1-006: seletor de responsáveis reais + motivo obrigatório na redistribuição
  const [usuariosEquipe, setUsuariosEquipe] = useState<
    Array<{ id: string; nome: string; papel: string }>
  >([])
  const [motivoRedistribuicao, setMotivoRedistribuicao] = useState('')
  const [pedindoMotivo, setPedindoMotivo] = useState(false)
  const [acaoPendente, setAcaoPendente] = useState<null | {
    tipo: 'responsavel' | 'prioridade'
    campos: Partial<PedidoTrello>
    antes: string
    depois: string
  }>(null)
  const [descricao, setDescricao] = useState('')
  const [editandoDescricao, setEditandoDescricao] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [novaTag, setNovaTag] = useState('')
  const [mostrarAddTag, setMostrarAddTag] = useState(false)

  // Checklist
  const [checklist, setChecklist] = useState<
    Array<{ id: string; texto: string; concluido: boolean }>
  >([])
  const [novoItemChecklist, setNovoItemChecklist] = useState('')
  const [salvando, setSalvando] = useState(false)

  // Sincronizar estado local quando o pedido selecionado mudar
  useEffect(() => {
    if (pedido) {
      setTitulo(pedido.razao_social || pedido.nome_fantasia || pedido.empresa || 'Sem título')
      setNomeFantasia(pedido.nome_fantasia || '')
      setEstado(pedido.estado)
      setPrioridade((pedido.prioridade as PrioridadePedido) || 'normal')
      setResponsavelNome(pedido.responsavel_nome || '')
      setResponsavelId(pedido.responsavel_id || '')
      setProximaAcao(pedido.proxima_acao || '')
      setMotivoRedistribuicao('')
      setPedindoMotivo(false)
      setAcaoPendente(null)
      setDescricao(pedido.condicoes?.descricao || '')
      setTags(Array.isArray(pedido.tags) ? pedido.tags : [])
      setChecklist(pedido.condicoes?.checklist || [])
      setEditandoTitulo(false)
      setEditandoDescricao(false)
      setMostrarAddTag(false)
      setNovaTag('')
      setNovoItemChecklist('')
    }
  }, [pedido])

  // T-F1-006: carrega usuários (vendedor/gestor/admin) para o seletor de responsável
  useEffect(() => {
    if (!aberto || !podeTrocarResponsavel()) return
    pb.collection('users')
      .getFullList<Array<{ id: string; name: string; role: string }>>({ sort: 'name' })
      .then((us) =>
        setUsuariosEquipe(
          us
            .filter((u) => ['vendedor', 'gestor', 'admin'].includes(u.role || ''))
            .map((u) => ({ id: u.id, nome: u.name || u.email, papel: u.role || '' })),
        ),
      )
      .catch(() => setUsuariosEquipe([]))
  }, [aberto])

  if (!pedido) return null

  const concluidos = checklist.filter((item) => item.concluido).length
  const progressoChecklist =
    checklist.length > 0 ? Math.round((concluidos / checklist.length) * 100) : 0

  async function handleSalvarGeral(camposExtras?: Partial<PedidoTrello>) {
    setSalvando(true)
    try {
      const condicoesAtualizadas: CondicoesMeta = {
        ...(pedido?.condicoes || {}),
        descricao,
        checklist,
      }

      const atualizado: PedidoTrello = {
        ...pedido!,
        razao_social: titulo,
        empresa: titulo,
        nome_fantasia: nomeFantasia,
        estado,
        prioridade,
        responsavel_nome: responsavelNome,
        responsavel_id: responsavelId,
        proxima_acao: proximaAcao,
        tags,
        condicoes: condicoesAtualizadas,
        ...camposExtras,
      }

      await onSalvar(atualizado)
    } finally {
      setSalvando(false)
    }
  }

  // T-F1-006 (CA-1-011): redistribuição/escalonamento exige motivo; o ator e os
  // estados anterior/novo são registrados pelo hook de auditoria no servidor.
  function solicitarRedistribuicao(
    campos: Partial<PedidoTrello>,
    antes: string,
    depois: string,
    tipo: 'responsavel' | 'prioridade',
  ) {
    if (antes === depois) {
      handleSalvarGeral(campos)
      return
    }
    setAcaoPendente({ tipo, campos, antes, depois })
    setPedindoMotivo(true)
  }

  function confirmarRedistribuicao() {
    const motivo = motivoRedistribuicao.trim()
    if (motivo.length < 10) {
      toast({
        title: 'Motivo obrigatório',
        description:
          'Descreva o motivo com pelo menos 10 caracteres — ele fica registrado na auditoria.',
        variant: 'destructive',
      })
      return
    }
    if (!acaoPendente) return
    const campos = { ...acaoPendente.campos, motivo_ultima_acao: motivo }
    setPedindoMotivo(false)
    setAcaoPendente(null)
    setMotivoRedistribuicao('')
    handleSalvarGeral(campos)
  }

  function handleAddTag() {
    if (!novaTag.trim()) return
    const limpo = novaTag.trim()
    if (!tags.includes(limpo)) {
      const novasTags = [...tags, limpo]
      setTags(novasTags)
      handleSalvarGeral({ tags: novasTags })
    }
    setNovaTag('')
    setMostrarAddTag(false)
  }

  function handleRemoverTag(tagParaRemover: string) {
    const novasTags = tags.filter((t) => t !== tagParaRemover)
    setTags(novasTags)
    handleSalvarGeral({ tags: novasTags })
  }

  function handleAddItemChecklist() {
    if (!novoItemChecklist.trim()) return
    const novo = {
      id: `check-${Date.now()}`,
      texto: novoItemChecklist.trim(),
      concluido: false,
    }
    const novoChecklist = [...checklist, novo]
    setChecklist(novoChecklist)
    setNovoItemChecklist('')
    handleSalvarGeral({
      condicoes: {
        ...(pedido?.condicoes || {}),
        descricao,
        checklist: novoChecklist,
      },
    })
  }

  function handleToggleItemChecklist(id: string) {
    const novoChecklist = checklist.map((item) =>
      item.id === id ? { ...item, concluido: !item.concluido } : item,
    )
    setChecklist(novoChecklist)
    handleSalvarGeral({
      condicoes: {
        ...(pedido?.condicoes || {}),
        descricao,
        checklist: novoChecklist,
      },
    })
  }

  function handleRemoverItemChecklist(id: string) {
    const novoChecklist = checklist.filter((item) => item.id !== id)
    setChecklist(novoChecklist)
    handleSalvarGeral({
      condicoes: {
        ...(pedido?.condicoes || {}),
        descricao,
        checklist: novoChecklist,
      },
    })
  }

  const produtosLista = Array.isArray(pedido.produtos) ? pedido.produtos : []

  return (
    <Dialog open={aberto} onOpenChange={(open) => !open && onFechar()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto p-0 gap-0 border-0 bg-neutral-50 dark:bg-neutral-900 rounded-xl shadow-2xl">
        {/* Top Header Bar Trello style */}
        <div className="bg-white dark:bg-neutral-800 p-6 border-b border-neutral-200 dark:border-neutral-700/60">
          <div className="flex items-start gap-3">
            <Package className="h-6 w-6 text-neutral-600 dark:text-neutral-300 mt-1 shrink-0" />
            <div className="flex-1 min-w-0">
              {editandoTitulo ? (
                <div className="flex items-center gap-2">
                  <Input
                    value={titulo}
                    onChange={(e) => setTitulo(e.target.value)}
                    className="text-lg font-semibold h-10 bg-white dark:bg-neutral-900"
                    autoFocus
                  />
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditandoTitulo(false)
                      handleSalvarGeral({ razao_social: titulo, empresa: titulo })
                    }}
                  >
                    Salvar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setTitulo(pedido.razao_social || pedido.empresa || '')
                      setEditandoTitulo(false)
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <h2
                  onClick={() => setEditandoTitulo(true)}
                  className="text-xl font-bold text-neutral-900 dark:text-neutral-100 cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-700/40 px-2 py-1 -mx-2 rounded transition-colors"
                  title="Clique para editar o título"
                >
                  {titulo}
                </h2>
              )}

              <div className="flex items-center gap-2 mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                <span className="font-mono bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 rounded text-neutral-700 dark:text-neutral-300">
                  {pedido.pedido_id}
                </span>
                <span>na lista</span>
                <span className="font-semibold text-neutral-700 dark:text-neutral-200 underline underline-offset-2">
                  {COLUNAS_PADRAO.find((c) => c.estado === estado)?.titulo || estado}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Content Body: 2 Columns like Trello */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Main Column (2 spans) */}
          <div className="md:col-span-2 space-y-6">
            {/* Metadados rápidos: Etiquetas / Responsável / Prioridade */}
            <div className="flex flex-wrap gap-4 items-start">
              {/* Etiquetas */}
              {tags.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                    Etiquetas
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tag, idx) => {
                      const cor = TAG_CORES[idx % TAG_CORES.length]
                      return (
                        <span
                          key={tag}
                          className={`group inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md ${cor.bg} ${cor.text}`}
                        >
                          {tag}
                          <button
                            type="button"
                            onClick={() => handleRemoverTag(tag)}
                            className="opacity-70 hover:opacity-100 transition-opacity"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Prioridade */}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                  Prioridade
                </h4>
                <Badge
                  variant="outline"
                  className={`${CORES_PRIORIDADE[prioridade].bg} ${CORES_PRIORIDADE[prioridade].text} border-0 flex items-center gap-1.5 font-medium`}
                >
                  <span className={`h-2 w-2 rounded-full ${CORES_PRIORIDADE[prioridade].dot}`} />
                  {CORES_PRIORIDADE[prioridade].label}
                </Badge>
              </div>

              {/* Responsável */}
              {responsavelNome && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                    Responsável
                  </h4>
                  <div className="flex items-center gap-1.5 bg-neutral-200 dark:bg-neutral-800 text-xs px-2.5 py-1 rounded-full text-neutral-800 dark:text-neutral-200 font-medium">
                    <User className="h-3.5 w-3.5" />
                    <span>{responsavelNome}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Descrição */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-neutral-800 dark:text-neutral-200 font-semibold text-sm">
                  <AlignLeft className="h-4 w-4" />
                  <span>Descrição</span>
                </div>
                {!editandoDescricao && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setEditandoDescricao(true)}
                  >
                    Editar
                  </Button>
                )}
              </div>

              {editandoDescricao ? (
                <div className="space-y-2">
                  <Textarea
                    value={descricao}
                    onChange={(e) => setDescricao(e.target.value)}
                    placeholder="Adicione uma descrição mais detalhada a este cartão..."
                    rows={4}
                    className="bg-white dark:bg-neutral-800"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditandoDescricao(false)
                        handleSalvarGeral()
                      }}
                      disabled={salvando}
                    >
                      Salvar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDescricao(pedido.condicoes?.descricao || '')
                        setEditandoDescricao(false)
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => setEditandoDescricao(true)}
                  className="min-h-[60px] p-3 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-700/60 text-sm cursor-pointer hover:bg-neutral-100/60 dark:hover:bg-neutral-800/80 transition-colors"
                >
                  {descricao ? (
                    <p className="whitespace-pre-wrap text-neutral-800 dark:text-neutral-200 leading-relaxed">
                      {descricao}
                    </p>
                  ) : (
                    <span className="text-neutral-400 italic">
                      Adicione uma descrição mais detalhada a este cartão...
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Checklist Trello */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-neutral-800 dark:text-neutral-200 font-semibold text-sm">
                  <CheckSquare className="h-4 w-4" />
                  <span>Checklist ({checklist.length})</span>
                </div>
                {checklist.length > 0 && (
                  <span className="text-xs text-neutral-500 font-medium">
                    {progressoChecklist}% concluído
                  </span>
                )}
              </div>

              {checklist.length > 0 && (
                <div className="w-full bg-neutral-200 dark:bg-neutral-700 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-500 h-full transition-all duration-300"
                    style={{ width: `${progressoChecklist}%` }}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                {checklist.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-2 rounded-md hover:bg-white dark:hover:bg-neutral-800 transition-colors text-sm group"
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={item.concluido}
                        onChange={() => handleToggleItemChecklist(item.id)}
                        className="h-4 w-4 rounded border-neutral-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span
                        className={
                          item.concluido
                            ? 'line-through text-neutral-400 dark:text-neutral-500'
                            : 'text-neutral-800 dark:text-neutral-200'
                        }
                      >
                        {item.texto}
                      </span>
                    </label>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-red-500"
                      onClick={() => handleRemoverItemChecklist(item.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <Input
                  value={novoItemChecklist}
                  onChange={(e) => setNovoItemChecklist(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleAddItemChecklist()
                    }
                  }}
                  placeholder="Adicionar um item..."
                  className="h-9 text-sm bg-white dark:bg-neutral-800"
                />
                <Button size="sm" variant="secondary" onClick={handleAddItemChecklist}>
                  Adicionar
                </Button>
              </div>
            </div>

            <IntegracaoSimulada pedido={pedido} onSalvar={onSalvar} />

            {/* Informações do Cliente & Pedido */}
            <div className="space-y-3 pt-2 border-t border-neutral-200 dark:border-neutral-700/60">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Informações de Contato e Local
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-white dark:bg-neutral-800/80 p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-700/50">
                <div className="flex items-start gap-2">
                  <User className="h-4 w-4 text-neutral-400 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-neutral-500 block">Contato:</span>
                    <span className="font-medium text-neutral-800 dark:text-neutral-200">
                      {pedido.contato_nome || pedido.contato || 'Não informado'}
                    </span>
                    {pedido.contato_cargo && (
                      <span className="text-xs text-neutral-500 block">
                        ({pedido.contato_cargo})
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Phone className="h-4 w-4 text-neutral-400 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-neutral-500 block">Telefone / Celular:</span>
                    <span className="font-medium text-neutral-800 dark:text-neutral-200">
                      {pedido.contato_celular || '—'}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Mail className="h-4 w-4 text-neutral-400 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-neutral-500 block">E-mail:</span>
                    <span className="font-medium text-neutral-800 dark:text-neutral-200 break-all">
                      {pedido.contato_email || '—'}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-neutral-400 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-neutral-500 block">Cidade / UF:</span>
                    <span className="font-medium text-neutral-800 dark:text-neutral-200">
                      {[pedido.endereco_cidade, pedido.endereco_estado]
                        .filter(Boolean)
                        .join(' - ') || '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Produtos Cadastrados */}
            {produtosLista.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Produtos ({produtosLista.length})
                </h4>
                <div className="border border-neutral-200 dark:border-neutral-700/60 rounded-lg overflow-hidden bg-white dark:bg-neutral-800">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-neutral-100 dark:bg-neutral-700/50 text-neutral-600 dark:text-neutral-300">
                        <th className="px-3 py-2 text-left font-semibold">Produto</th>
                        <th className="px-3 py-2 text-left font-semibold">Tamanho</th>
                        <th className="px-3 py-2 text-right font-semibold">Qtd.</th>
                        <th className="px-3 py-2 text-right font-semibold">Objetivo Custo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-700/40">
                      {produtosLista.map((prod) => (
                        <tr key={prod.id}>
                          <td className="px-3 py-2 font-medium">{prod.produto}</td>
                          <td className="px-3 py-2 text-neutral-500">{prod.tamanho || '—'}</td>
                          <td className="px-3 py-2 text-right">{prod.quantidade || '—'}</td>
                          <td className="px-3 py-2 text-right">{prod.objetivo_custo || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Sidebar / Ações Trello Style (1 span) */}
          <div className="space-y-5">
            {/* Seletor de Lista / Estado */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Mover para Lista
              </Label>
              <Select
                value={estado}
                onValueChange={(val) => {
                  const novoEstado = val as EstadoPedido
                  setEstado(novoEstado)
                  handleSalvarGeral({ estado: novoEstado })
                }}
              >
                <SelectTrigger className="bg-white dark:bg-neutral-800 text-xs h-9">
                  <SelectValue placeholder="Selecione o estado" />
                </SelectTrigger>
                <SelectContent>
                  {COLUNAS_PADRAO.map((col) => (
                    <SelectItem key={col.id} value={col.id}>
                      {col.titulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Prioridade */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Prioridade
              </Label>
              <Select
                value={prioridade}
                onValueChange={(val) => {
                  const novaPrioridade = val as PrioridadePedido
                  setPrioridade(novaPrioridade)
                  // Escalonamento (alta/urgente) exige motivo — CA-1-011
                  if (novaPrioridade === 'alta' || novaPrioridade === 'urgente') {
                    solicitarRedistribuicao(
                      { prioridade: novaPrioridade },
                      (pedido.prioridade as PrioridadePedido) || 'normal',
                      novaPrioridade,
                      'prioridade',
                    )
                  } else {
                    handleSalvarGeral({ prioridade: novaPrioridade })
                  }
                }}
              >
                <SelectTrigger className="bg-white dark:bg-neutral-800 text-xs h-9">
                  <SelectValue placeholder="Selecione a prioridade" />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(CORES_PRIORIDADE) as PrioridadePedido[]).map((pri) => (
                    <SelectItem key={pri} value={pri}>
                      <span className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${CORES_PRIORIDADE[pri].dot}`} />
                        {CORES_PRIORIDADE[pri].label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Responsável — T-F1-006: seletor de usuários reais (gestor/admin) */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Responsável
              </Label>
              {podeTrocarResponsavel() ? (
                <Select
                  value={responsavelId}
                  onValueChange={(uid) => {
                    if (uid === 'sem-responsavel') {
                      const antes = responsavelNome || 'sem responsável'
                      setResponsavelId('')
                      setResponsavelNome('')
                      solicitarRedistribuicao(
                        { responsavel_id: '', responsavel_nome: '' },
                        antes,
                        'sem responsável',
                        'responsavel',
                      )
                      return
                    }
                    const u = usuariosEquipe.find((x) => x.id === uid)
                    if (!u) return
                    const antes = responsavelNome || 'sem responsável'
                    setResponsavelId(u.id)
                    setResponsavelNome(u.nome)
                    solicitarRedistribuicao(
                      { responsavel_id: u.id, responsavel_nome: u.nome },
                      antes,
                      u.nome,
                      'responsavel',
                    )
                  }}
                >
                  <SelectTrigger className="bg-white dark:bg-neutral-800 text-xs h-9">
                    <SelectValue placeholder="Selecionar responsável" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sem-responsavel">Sem responsável</SelectItem>
                    {usuariosEquipe.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  {responsavelNome || 'Sem responsável'} — somente o gestor pode redistribuir.
                </div>
              )}
            </div>

            {/* Próxima Ação */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Próxima Ação
              </Label>
              <div className="flex gap-1.5">
                <Input
                  value={proximaAcao}
                  onChange={(e) => setProximaAcao(e.target.value)}
                  placeholder="Ex: Ligar amanhã 14h"
                  className="h-8 text-xs bg-white dark:bg-neutral-800"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-2 text-xs"
                  onClick={() => handleSalvarGeral({ proxima_acao: proximaAcao })}
                >
                  OK
                </Button>
              </div>
            </div>

            {/* Adicionar Etiquetas */}
            <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-700/60">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                Adicionar Etiqueta
              </Label>
              {mostrarAddTag ? (
                <div className="space-y-2 bg-white dark:bg-neutral-800 p-2.5 rounded border border-neutral-200 dark:border-neutral-700">
                  <Input
                    value={novaTag}
                    onChange={(e) => setNovaTag(e.target.value)}
                    placeholder="Nome da etiqueta"
                    className="h-8 text-xs"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                  />
                  <div className="flex gap-1.5">
                    <Button size="sm" className="h-7 text-xs flex-1" onClick={handleAddTag}>
                      Adicionar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={() => setMostrarAddTag(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start text-xs h-8 bg-white dark:bg-neutral-800"
                  onClick={() => setMostrarAddTag(true)}
                >
                  <Tag className="h-3.5 w-3.5 mr-2" />+ Nova Etiqueta
                </Button>
              )}
            </div>

            {/* Ações Avançadas */}
            <div className="space-y-2 pt-3 border-t border-neutral-200 dark:border-neutral-700/60">
              <Label className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                Ações do Cartão
              </Label>

              {onAbrirFormularioCompleto && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start text-xs h-8 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                  onClick={() => {
                    onFechar()
                    onAbrirFormularioCompleto(pedido)
                  }}
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-2" />
                  Editar formulário completo
                </Button>
              )}

              {onExcluir && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start text-xs h-8 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 border-red-200"
                  onClick={() => {
                    if (window.confirm(`Excluir o pedido ${pedido.pedido_id}?`)) {
                      onExcluir(pedido.id)
                      onFechar()
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-2" />
                  Excluir cartão
                </Button>
              )}
            </div>

            {/* Metas / Datas */}
            <div className="text-[11px] text-neutral-400 dark:text-neutral-500 space-y-1 pt-3 border-t border-neutral-200 dark:border-neutral-700/60">
              <div className="flex items-center gap-1.5">
                <Calendar className="h-3 w-3" />
                <span>Criado: {new Date(pedido.created).toLocaleDateString('pt-BR')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="h-3 w-3" />
                <span>Atualizado: {new Date(pedido.updated).toLocaleDateString('pt-BR')}</span>
              </div>
            </div>
          </div>
        </div>

        {/* T-F1-006 (CA-1-011): motivo obrigatório de redistribuição/escalonamento */}
        <Dialog open={pedindoMotivo} onOpenChange={(v) => !v && setPedindoMotivo(false)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {acaoPendente?.tipo === 'prioridade'
                  ? 'Escalonar prioridade'
                  : 'Redistribuir responsável'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <p className="text-neutral-600 dark:text-neutral-300">
                {acaoPendente?.tipo === 'prioridade' ? 'Prioridade' : 'Responsável'}:{' '}
                <strong>{acaoPendente?.antes}</strong> → <strong>{acaoPendente?.depois}</strong>
              </p>
              <p className="text-xs text-neutral-500">
                O motivo, o autor e os estados anterior/novo ficam registrados na auditoria.
              </p>
              <Textarea
                value={motivoRedistribuicao}
                onChange={(e) => setMotivoRedistribuicao(e.target.value)}
                placeholder="Descreva o motivo (mínimo 10 caracteres)…"
                rows={3}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPedindoMotivo(false)}>
                  Cancelar
                </Button>
                <Button size="sm" onClick={confirmarRedistribuicao}>
                  Confirmar com motivo
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}
