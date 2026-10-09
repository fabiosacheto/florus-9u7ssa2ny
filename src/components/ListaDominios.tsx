/* T-F2-001 — Emenda champion (09/10/2026): gestão das listas de Linhas e Fontes.
   Pedido do champion: "um local para fazer esse tipo de cadastro (inclusão, alteração
   e exclusão)". Coleção dominios — leitura para todos autenticados; escrita gestor/admin.
   Exclusão física bloqueada no servidor (retenção); "excluir" aqui = desativar (ativo=false),
   que mantém o histórico e some da seleção. */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { Plus, X } from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface Dominio {
  id: string
  tipo: 'linha' | 'fonte'
  valor: string
  ativo: boolean
  ordem: number
}

export interface ListaDominiosProps {
  onVoltar: () => void
}

export default function ListaDominios({ onVoltar }: ListaDominiosProps) {
  const [itens, setItens] = useState<Dominio[]>([])
  const [carregando, setCarregando] = useState(true)
  const [tipo, setTipo] = useState<'linha' | 'fonte'>('linha')
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)

  async function carregar() {
    setCarregando(true)
    try {
      const ps = await pb.collection('dominios').getFullList<Dominio>({
        sort: 'tipo,ordem,valor',
      })
      setItens(ps)
    } catch {
      toast({
        title: 'Erro ao carregar listas',
        description: 'Confirme sua permissão e tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
  }, [])

  async function salvar() {
    const v = valor.trim()
    if (v.length < 2) {
      toast({
        title: 'Nome muito curto',
        description: 'Informe o nome da linha ou fonte (mín. 2 caracteres).',
        variant: 'destructive',
      })
      return
    }
    setSalvando(true)
    try {
      const auth = pb.authStore.model as { id?: string; name?: string; email?: string } | null
      const corpo = {
        tipo,
        valor: v,
        ativo: true,
        responsavel_id: auth?.id || '',
        responsavel_nome: auth?.name || auth?.email || '',
      }
      if (editandoId) {
        await pb.collection('dominios').update(editandoId, corpo)
        toast({ title: 'Item alterado', description: `${v} atualizado na lista de ${tipo}s.` })
      } else {
        await pb.collection('dominios').create(corpo)
        toast({ title: 'Item incluído', description: `${v} entrou na lista de ${tipo}s.` })
      }
      setValor('')
      setEditandoId(null)
      await carregar()
    } catch (e) {
      toast({
        title: 'Erro ao salvar',
        description: e instanceof Error ? e.message : 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  async function alternarAtivo(item: Dominio) {
    try {
      await pb.collection('dominios').update(item.id, { ativo: !item.ativo })
      toast({
        title: item.ativo ? 'Item desativado' : 'Item reativado',
        description: item.ativo
          ? `"${item.valor}" saiu da seleção (histórico preservado).`
          : `"${item.valor}" voltou à seleção.`,
      })
      await carregar()
    } catch (e) {
      toast({
        title: 'Erro ao alterar',
        description: e instanceof Error ? e.message : 'Tente novamente.',
        variant: 'destructive',
      })
    }
  }

  const linhas = itens.filter((i) => i.tipo === 'linha')
  const fontes = itens.filter((i) => i.tipo === 'fonte')

  return (
    <div className="space-y-6">
      {/* Inclusão / alteração */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold border-b pb-1">
          {editandoId ? 'Alterar item da lista' : 'Incluir item na lista'}
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1 w-40">
            <Label>Lista</Label>
            <Select
              value={tipo}
              onValueChange={(v) => {
                setTipo(v as 'linha' | 'fonte')
                if (editandoId) {
                  setEditandoId(null)
                  setValor('')
                }
              }}
              disabled={!!editandoId}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="linha">Linha</SelectItem>
                <SelectItem value="fonte">Fonte</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 flex-1 min-w-[240px]">
            <Label>Nome</Label>
            <Input
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              placeholder={
                tipo === 'linha' ? 'Ex.: Capilar' : 'Ex.: Tabela jan-2025 (Excel controlado)'
              }
            />
          </div>
          <Button onClick={salvar} disabled={salvando}>
            <Plus className="h-4 w-4 mr-1" />
            {editandoId ? 'Salvar alteração' : 'Incluir'}
          </Button>
          {editandoId && (
            <Button
              variant="ghost"
              onClick={() => {
                setEditandoId(null)
                setValor('')
              }}
            >
              Cancelar
            </Button>
          )}
        </div>
      </section>

      {/* Listas */}
      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[
            { titulo: 'Linhas de produto', lista: linhas },
            { titulo: 'Fontes de preço', lista: fontes },
          ].map(({ titulo, lista }) => (
            <section key={titulo} className="space-y-2">
              <h3 className="text-base font-semibold border-b pb-1">
                {titulo} <span className="text-xs text-muted-foreground">({lista.length})</span>
              </h3>
              <ul className="border rounded-lg divide-y">
                {lista.map((i) => (
                  <li key={i.id} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span className={i.ativo ? '' : 'text-muted-foreground line-through'}>
                      {i.valor}
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge variant={i.ativo ? 'default' : 'outline'}>
                        {i.ativo ? 'ativo' : 'inativo'}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          setEditandoId(i.id)
                          setTipo(i.tipo)
                          setValor(i.valor)
                        }}
                      >
                        Alterar
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => alternarAtivo(i)}
                        title={i.ativo ? 'Desativar (exclusão lógica)' : 'Reativar'}
                      >
                        {i.ativo ? <X className="h-3.5 w-3.5" /> : 'Reativar'}
                      </Button>
                    </div>
                  </li>
                ))}
                {lista.length === 0 && (
                  <li className="px-3 py-3 text-sm text-muted-foreground">Lista vazia.</li>
                )}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Exclusão física é bloqueada no servidor (retenção) — "excluir" desativa o item, que
        permanece no histórico e some da seleção. Alterações ficam registradas na auditoria.
      </p>
      <Button variant="outline" onClick={onVoltar}>
        Voltar
      </Button>
    </div>
  )
}
