/* T-F2-001 — Catálogo de produtos: cadastro (gestor/admin) e consulta (vendedor).
   CA-2-001: cadastro gera produto_id único com estado · CA-2-002/003: pendências
   nomeadas, itens pendentes nunca visíveis ao vendedor · RN-2.004: SKU duplicado
   bloqueado · RN-2.005: exclusão bloqueada. RLS server-side garante o filtro;
   a UI espelha a regra para feedback imediato. */

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Printer } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'
import {
  calcularPendencias,
  rotuloPendencia,
  skuDuplicado,
  statusDerivado,
  visivelAoVendedor,
  type Produto,
} from '@/lib/produtos'

// Emenda champion (09/10): Linha e Fonte passam a ser SELEÇÃO (lista governada na
// coleção dominios — inclusão/alteração/desativação na tela Linhas e Fontes).
interface Dominio {
  id: string
  tipo: 'linha' | 'fonte'
  valor: string
  ativo: boolean
}
const VAZIO: Produto = {
  produto_id: '',
  nome: '',
  linha: '',
  sku: '',
  unidade: '',
  densidade: null,
  preco_kg: null,
  lote_minimo: null,
  taxas: {},
  fonte: '',
  vigencia_fim: '',
  status: 'rascunho',
  pendencias: [],
  versao: 1,
  substituido_por: '',
  responsavel_id: '',
  responsavel_nome: '',
}

export default function CatalogoProdutos({
  onVoltar,
  onAbrirDominios,
}: {
  onVoltar: () => void
  onAbrirDominios?: () => void
}) {
  const [carregando, setCarregando] = useState(true)
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [erro, setErro] = useState(false)
  const [linhas, setLinhas] = useState<Dominio[]>([])
  const [fontes, setFontes] = useState<Dominio[]>([])
  const [form, setForm] = useState<Produto>(VAZIO)
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  // Emenda champion (09/10, decisão 1 do Teste 1): completar/aprovar item pendente
  // DIRETO na tela — carrega o item no formulário e salva como UPDATE (histórico
  // preservado: o item nunca é apagado, só atualizado com motivo na auditoria).
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const gestor = podeVerTudo()

  async function carregar() {
    setCarregando(true)
    try {
      const ps = await pb.collection('produtos').getFullList<Produto & { id: string }>({
        sort: '-created',
        filter: gestor ? '' : "status = 'aprovado'",
      })
      setProdutos(ps)
      setErro(false)
    } catch {
      setErro(true)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
    carregarDominios()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Carrega as listas governadas (Linhas e Fontes) da coleção dominios.
  async function carregarDominios() {
    try {
      const ds = await pb.collection('dominios').getFullList<Dominio>({ sort: 'tipo,ordem,valor' })
      setLinhas(ds.filter((d) => d.tipo === 'linha' && d.ativo))
      setFontes(ds.filter((d) => d.tipo === 'fonte' && d.ativo))
    } catch {
      // sem listas ainda: campos ficam texto livre (fallback seguro)
    }
  }
  const pendenciasForm = useMemo(() => calcularPendencias(form), [form])
  const statusForm = useMemo(() => statusDerivado(form), [form])
  const skuDuplicadoForm = useMemo(
    () => gestor && form.sku !== '' && skuDuplicado(form, produtos),
    [gestor, form, produtos],
  )

  function campo<K extends keyof Produto>(k: K, v: Produto[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  // Carrega um item pendente no formulário para completar (decisão champion 09/10).
  function iniciarEdicao(p: Produto & { id?: string }) {
    setForm({ ...p })
    setEditandoId(p.id ?? null)
    setMotivo('')
    // rolar até o formulário de cadastro
    document.getElementById('form-cadastro-produto')?.scrollIntoView({ behavior: 'smooth' })
  }

  function cancelarEdicao() {
    setForm(VAZIO)
    setEditandoId(null)
    setMotivo('')
  }
  async function salvar() {
    if (!form.nome || !form.linha || !form.sku) {
      toast({
        title: 'Preencha nome, linha e SKU',
        description: 'São a identidade mínima do item no catálogo.',
        variant: 'destructive',
      })
      return
    }
    if (skuDuplicadoForm) {
      toast({
        title: 'SKU já cadastrado nesta linha',
        description: 'Substitua a versão existente em vez de criar outra (RN-2.004).',
        variant: 'destructive',
      })
      return
    }
    // Emenda champion (09/10): ao COMPLETAR um item pendente, o motivo é obrigatório
    // (fica na auditoria com quem aprovou e por quê) — igual à aprovação na criação.
    const pendsFinal = calcularPendencias(form)
    if (editandoId && pendsFinal.length > 0) {
      toast({
        title: 'Complete os campos pendentes',
        description: `Falta: ${pendsFinal.map(rotuloPendencia).join('; ')}`,
        variant: 'destructive',
      })
      return
    }
    if (editandoId && motivo.trim().length < 10) {
      toast({
        title: 'Motivo da aprovação obrigatório',
        description: 'Mínimo de 10 caracteres — registra quem aprovou e por quê (auditoria).',
        variant: 'destructive',
      })
      return
    }
    setSalvando(true)
    try {
      // Padrão do app (TrelloBoard etc.): authStore.model — authStore.record() não
      // existe na versão do SDK instalada (erro do teste do champion, 08/10).
      const auth = pb.authStore.model as { id?: string; name?: string; email?: string } | null
      const body = {
        ...form,
        produto_id: form.produto_id || `PROD-${Date.now().toString(36).toUpperCase()}`,
        status: statusForm,
        responsavel_id: auth?.id || '',
        responsavel_nome: auth?.name || auth?.email || '',
        motivo,
      }
      if (editandoId) {
        // UPDATE do item (completar pendente OU editar vigente — champion 14/10):
        // histórico preservado, auditoria server-side com motivo obrigatório.
        await pb.collection('produtos').update(editandoId, body)
        toast({
          title: 'Item atualizado',
          description:
            'Alteração registrada na auditoria com o motivo. O histórico é preservado (nada é apagado).',
        })
      } else {
        await pb.collection('produtos').create(body)
        toast({
          title: 'Produto cadastrado',
          description:
            pendenciasForm.length > 0
              ? `Item em pendente_aprovacao — pendências: ${pendenciasForm.map(rotuloPendencia).join('; ')}`
              : 'Item aprovado e visível ao vendedor.',
        })
      }
      setForm(VAZIO)
      setEditandoId(null)
      setMotivo('')
      await carregar()
    } catch (e) {
      toast({
        title: 'Erro ao salvar produto',
        description: e instanceof Error ? e.message : 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }
  // Emenda champion (08/10, feedback do Teste 1): itens substituídos são HISTÓRICO —
  // ficam no banco (retenção permanente) mas somem da lista, como o Pipe faz desde a
  // v0.0.65. A massa de teste CP-F2-001 (marcada substituida na v0.0.95) deixou de
  // aparecer para o gestor.
  const visiveis = produtos
    .filter((p) => p.status !== 'substituido')
    .filter((p) => visivelAoVendedor(p) || gestor)

  return (
    <Card className="w-full max-w-6xl mx-auto print:border-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Catálogo de Produtos — cadastro governado (Fase 2)</CardTitle>
          <div className="flex items-center gap-2 print:hidden">
            {gestor && onAbrirDominios && (
              <Button
                variant="outline"
                size="sm"
                onClick={onAbrirDominios}
                title="Incluir, alterar ou desativar itens das listas de Linha e Fonte"
              >
                Linhas e Fontes
              </Button>
            )}
            <Button variant="ghost" onClick={onVoltar}>
              Voltar
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-1" />
              Imprimir / PDF
            </Button>
          </div>
        </div>{' '}
        <p className="text-xs text-muted-foreground">
          {gestor
            ? 'Você cadastra e aprova itens. Pendências ficam nomeadas por item — nada é usado em silêncio (RQ-004).'
            : 'Consulta: você vê somente itens aprovados e vigentes (CA-2-002/003).'}
        </p>
      </CardHeader>

      <CardContent className="space-y-8">
        {erro && (
          <p className="text-sm text-destructive">
            Não foi possível carregar o catálogo — confirme sua permissão e tente novamente.
          </p>
        )}
        {carregando ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <>
            {/* Consulta — todos os papéis */}
            <section className="space-y-3">
              <h3 className="text-base font-semibold border-b pb-1">Itens do catálogo</h3>
              {visiveis.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum item{' '}
                  {gestor ? 'cadastrado ainda.' : 'aprovado no momento — pendências em revisão.'}
                </p>
              ) : (
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">ID</th>
                        <th className="text-left px-3 py-2 font-medium">Produto</th>
                        <th className="text-left px-3 py-2 font-medium">Linha</th>
                        <th className="text-left px-3 py-2 font-medium">SKU</th>
                        <th className="text-left px-3 py-2 font-medium">Unidade</th>
                        <th className="text-left px-3 py-2 font-medium">Preço/kg</th>
                        <th className="text-left px-3 py-2 font-medium">Lote mín.</th>
                        <th className="text-left px-3 py-2 font-medium">Vigência</th>
                        <th className="text-left px-3 py-2 font-medium">Status</th>
                        {gestor && <th className="text-left px-3 py-2 font-medium">Pendências</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {visiveis.map((p) => {
                        const pend = calcularPendencias(p)
                        return (
                          <tr key={p.produto_id} className="border-t align-top">
                            <td className="px-3 py-2 font-mono text-xs">{p.produto_id}</td>
                            <td className="px-3 py-2 font-medium">{p.nome}</td>
                            <td className="px-3 py-2">{p.linha}</td>
                            <td className="px-3 py-2 font-mono text-xs">{p.sku}</td>
                            <td className="px-3 py-2">{p.unidade || '—'}</td>
                            <td className="px-3 py-2">
                              {p.preco_kg != null
                                ? `R$ ${p.preco_kg.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                                : '—'}
                            </td>
                            <td className="px-3 py-2">{p.lote_minimo ?? '—'}</td>
                            <td className="px-3 py-2 text-xs">
                              {p.vigencia_fim
                                ? (() => {
                                    // PocketBase grava timestamp completo ("2027-12-31 00:00:00.000Z");
                                    // exibir só a data em DD/MM/AAAA (emenda champion 08/10).
                                    const s = String(p.vigencia_fim).slice(0, 10)
                                    const [y, m, d] = s.split('-').map(Number)
                                    return s.includes('-') && y && m && d
                                      ? `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
                                      : p.vigencia_fim
                                  })()
                                : '—'}
                            </td>{' '}
                            <td className="px-3 py-2">
                              <Badge
                                variant={
                                  p.status === 'aprovado'
                                    ? 'default'
                                    : p.status === 'substituido'
                                      ? 'outline'
                                      : 'secondary'
                                }
                              >
                                {p.status}
                              </Badge>
                            </td>
                            {gestor && (
                              <td className="px-3 py-2 text-xs max-w-[220px]">
                                {pend.length === 0 ? '—' : pend.map(rotuloPendencia).join('; ')}
                                {/* Considerações do champion (14/10): botão EDITAR para
                                    itens vigentes (aprovado ou pendente) — carrega no form
                                    e salva como UPDATE com motivo (auditoria); substituído
                                    NUNCA é editável (histórico). */}
                                {p.status !== 'substituido' && (
                                  <div className="mt-1">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 text-xs"
                                      onClick={() => iniciarEdicao(p)}
                                    >
                                      {p.status === 'pendente_aprovacao'
                                        ? 'Completar e aprovar'
                                        : 'Editar'}
                                    </Button>
                                  </div>
                                )}
                              </td>
                            )}
                          </tr>
                        )
                      })}{' '}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Cadastro — somente gestor/admin (RLS espelhada na UI) */}
            {gestor && (
              <section id="form-cadastro-produto" className="space-y-3 print:hidden">
                <h3 className="text-base font-semibold border-b pb-1">
                  {editandoId
                    ? 'Completar item pendente (salvar substitui o status — auditoria registra)'
                    : 'Cadastrar novo item (linha piloto)'}
                </h3>
                {editandoId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={cancelarEdicao}
                  >
                    Cancelar edição
                  </Button>
                )}{' '}
                <p className="text-xs text-muted-foreground">
                  Campos mínimos: unidade, preço/kg e lote mínimo. Sem eles, o item fica em{' '}
                  <code>pendente_aprovacao</code> com a pendência nomeada (RN-2.001) — o cadastro
                  incompleto NÃO é bloqueado. A densidade entra numa fase futura (SPEC-2-002).
                </p>{' '}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label>Nome do produto *</Label>
                    <Input
                      value={form.nome}
                      onChange={(e) => campo('nome', e.target.value)}
                      placeholder="Ex.: Shampoo Hidratante Premium Vegano"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Linha *</Label>
                    <Select
                      value={form.linha || undefined}
                      onValueChange={(v) => campo('linha', v)}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione a linha" />
                      </SelectTrigger>
                      <SelectContent>
                        {linhas.map((l) => (
                          <SelectItem key={l.id} value={l.valor}>
                            {l.valor}
                          </SelectItem>
                        ))}
                        {linhas.length === 0 && <SelectItem value="Outros">Outros</SelectItem>}
                      </SelectContent>
                    </Select>
                    {editandoId && (
                      <p className="text-xs text-muted-foreground">
                        Se a linha do item não estiver na lista, inclua-a em "Linhas e Fontes"
                        (botão no topo).
                      </p>
                    )}
                  </div>{' '}
                  <div className="space-y-1">
                    <Label>SKU *</Label>
                    <Input
                      value={form.sku}
                      onChange={(e) => campo('sku', e.target.value)}
                      placeholder="Ex.: SHM-001"
                    />
                    {skuDuplicadoForm && (
                      <p className="text-xs text-destructive">
                        SKU já existe nesta linha — cadastro será bloqueado (RN-2.004).
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label>Unidade</Label>
                    <Select
                      value={form.unidade || undefined}
                      onValueChange={(v) => campo('unidade', v as 'mL' | 'g')}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="mL ou g" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mL">mL</SelectItem>
                        <SelectItem value="g">g</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>Preço por kg (R$)</Label>{' '}
                    <Input
                      type="number"
                      step="0.01"
                      value={form.preco_kg ?? ''}
                      onChange={(e) =>
                        campo('preco_kg', e.target.value ? Number(e.target.value) : null)
                      }
                      placeholder="Ex.: 28.50"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Lote mínimo (kg)</Label>
                    <Input
                      type="number"
                      step="1"
                      value={form.lote_minimo ?? ''}
                      onChange={(e) =>
                        campo('lote_minimo', e.target.value ? Number(e.target.value) : null)
                      }
                      placeholder="Ex.: 50"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Fonte *</Label>
                    <Select
                      value={form.fonte || undefined}
                      onValueChange={(v) => campo('fonte', v)}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="De onde vem o preço" />
                      </SelectTrigger>
                      <SelectContent>
                        {fontes.map((f) => (
                          <SelectItem key={f.id} value={f.valor}>
                            {f.valor}
                          </SelectItem>
                        ))}
                        {fontes.length === 0 && (
                          <SelectItem value="Tabela jan-2025 (Excel controlado)">
                            Tabela jan-2025 (Excel controlado)
                          </SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      De onde vem a informação deste produto (planilha, catálogo do cliente, lista
                      oficial). Serve para rastrear a origem do preço — regra do processo
                      (RN-2.002). Escolha na lista; fontes novas se cadastram em "Linhas e Fontes"
                      (botão no topo).
                    </p>
                  </div>{' '}
                  <div className="space-y-1">
                    <Label>Vigência final</Label>
                    <Input
                      type="date"
                      value={form.vigencia_fim}
                      onChange={(e) => campo('vigencia_fim', e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1 max-w-[520px]">
                  <Label>Motivo da aprovação (opcional)</Label>
                  <Input
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    placeholder="Ex.: Preço confirmado na tabela jan-2025 — registro fica na auditoria"
                  />
                  <p className="text-xs text-muted-foreground">
                    Só é exigido quando o item entra direto como <strong>aprovado</strong> (todos os
                    campos preenchidos): fica registrado QUEM aprovou e POR QUÊ. Se o item estiver
                    incompleto, pode deixar em branco.
                  </p>
                </div>{' '}
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={salvar} disabled={salvando}>
                    {salvando
                      ? 'Salvando…'
                      : editandoId
                        ? 'Salvar alterações'
                        : 'Cadastrar produto'}
                  </Button>
                  {pendenciasForm.length > 0 ? (
                    <p className="text-xs text-amber-600">
                      Status previsto: <strong>pendente_aprovacao</strong> —{' '}
                      {pendenciasForm.map(rotuloPendencia).join('; ')}
                    </p>
                  ) : (
                    <p className="text-xs text-green-700">
                      Status previsto: <strong>aprovado</strong> (visível ao vendedor)
                    </p>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
