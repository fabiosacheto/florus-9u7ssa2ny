/* T-F2-001 — Catálogo de produtos: cadastro (gestor/admin) e consulta (vendedor).
   CA-2-001: cadastro gera produto_id único com estado · CA-2-002/003: pendências
   nomeadas, itens pendentes nunca visíveis ao vendedor · RN-2.004: SKU duplicado
   bloqueado · RN-2.005: exclusão bloqueada. RLS server-side garante o filtro;
   a UI espelha a regra para feedback imediato. */

import { Fragment, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Printer, Search, ArrowUpDown, X } from 'lucide-react'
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

// T-F2-006 — registro da trilha de preço (duas aprovações, exceções e rollback).
interface TrilhaPreco {
  id: string
  produto_id: string
  produto_nome: string
  preco_antigo: number
  preco_novo: number
  motivo: string
  excecao: boolean
  excecao_motivo: string
  estado: 'aguardando_2a_aprovacao' | 'vigente' | 'rejeitado' | 'rollback'
  aprovador1_nome: string
  aprovador1_papel: string
  aprovador2_nome: string
  rollback_de: string
  versao: number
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
  // T-F2-006 — trilha de preço (só gestor/admin; RLS espelhada na UI)
  const [trilha, setTrilha] = useState<TrilhaPreco[]>([])
  const [formTrilha, setFormTrilha] = useState({
    produto_id: '',
    preco_novo: '',
    motivo: '',
    excecao: false,
    excecao_motivo: '',
  })
  const [acaoPend, setAcaoPend] = useState<{ tipo: 'rejeitar' | 'rollback'; id: string } | null>(
    null,
  )
  const [motivoAcao, setMotivoAcao] = useState('')
  const [salvandoTrilha, setSalvandoTrilha] = useState(false)
  // Emendas do champion (22/10): busca inteligente + ordenador multi-campo
  // no Catálogo e na Trilha de preço; seletor de produto da trilha pesquisável.
  const [busca, setBusca] = useState('')
  const [ordens, setOrdens] = useState<{ campo: string; dir: 'asc' | 'desc' }[]>([])
  const [buscaTrilha, setBuscaTrilha] = useState('')
  const [ordensTrilha, setOrdensTrilha] = useState<{ campo: string; dir: 'asc' | 'desc' }[]>([])
  const [seletorTrilha, setSeletorTrilha] = useState('')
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
    if (gestor) carregarTrilha()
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

  // ===== T-F2-006 — Trilha de preço: duas aprovações, exceções e rollback =====
  // Decisões do champion (20/10): D1 gestor+admin (2ª de pessoa distinta do outro
  // papel) · D2 duas sempre · D3 exceção proposta pelo gestor, 2ª só admin ·
  // D4 rollback gestor/admin com motivo · D5 sem vigência extra.
  async function carregarTrilha() {
    try {
      const ts = await pb.collection('trilha_preco').getFullList<TrilhaPreco>({ sort: '-created' })
      setTrilha(ts)
    } catch {
      // sem acesso ou sem registros — seção fica vazia (nunca quebra o catálogo)
    }
  }

  async function proporAlteracao() {
    if (!formTrilha.produto_id) {
      toast({
        title: 'Selecione o produto',
        description: 'A alteração de preço é sempre sobre um item do catálogo.',
        variant: 'destructive',
      })
      return
    }
    const novo = parseFloat(formTrilha.preco_novo.replace(',', '.'))
    if (!(novo > 0)) {
      toast({
        title: 'Preço novo inválido',
        description: 'Informe o preço novo em R$/kg (maior que zero).',
        variant: 'destructive',
      })
      return
    }
    if (formTrilha.motivo.trim().length < 10) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Mínimo de 10 caracteres — registra quem propôs e por quê (auditoria).',
        variant: 'destructive',
      })
      return
    }
    if (formTrilha.excecao && formTrilha.excecao_motivo.trim().length < 10) {
      toast({
        title: 'Motivo da exceção obrigatório',
        description: 'A exceção de preço/piso exige justificativa própria (mín. 10).',
        variant: 'destructive',
      })
      return
    }
    setSalvandoTrilha(true)
    try {
      await pb.collection('trilha_preco').create({
        produto_id: formTrilha.produto_id,
        preco_novo: novo,
        motivo: formTrilha.motivo.trim(),
        excecao: formTrilha.excecao,
        excecao_motivo: formTrilha.excecao ? formTrilha.excecao_motivo.trim() : '',
      })
      toast({
        title: '1ª aprovação registrada',
        description:
          'Aguardando a 2ª aprovação de pessoa distinta — o catálogo segue no preço atual até lá (AC-011).',
      })
      setFormTrilha({
        produto_id: '',
        preco_novo: '',
        motivo: '',
        excecao: false,
        excecao_motivo: '',
      })
      await carregarTrilha()
    } catch (e) {
      toast({
        title: 'Não foi possível propor a alteração',
        description: e instanceof Error ? e.message : 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvandoTrilha(false)
    }
  }

  async function aprovar2Preco(t: TrilhaPreco) {
    setSalvandoTrilha(true)
    try {
      await pb.collection('trilha_preco').update(t.id, { acao: 'aprovar2' })
      toast({
        title: 'Preço vigente',
        description:
          '2ª aprovação registrada — o preço novo já vale no catálogo e no cálculo de investimento.',
      })
      await Promise.all([carregar(), carregarTrilha()])
    } catch (e) {
      toast({
        title: 'Aprovação não concluída',
        description: e instanceof Error ? e.message : 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvandoTrilha(false)
    }
  }

  function confirmarAcao() {
    if (!acaoPend) return
    if (motivoAcao.trim().length < 10) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Mínimo de 10 caracteres — fica na auditoria.',
        variant: 'destructive',
      })
      return
    }
    const alvo = trilha.find((t) => t.id === acaoPend.id)
    if (!alvo) return
    setSalvandoTrilha(true)
    const tipo = acaoPend.tipo
    const exec =
      tipo === 'rejeitar'
        ? pb
            .collection('trilha_preco')
            .update(alvo.id, { acao: 'rejeitar', motivo: motivoAcao.trim() })
        : pb.collection('trilha_preco').create({
            produto_id: alvo.produto_id,
            preco_novo: alvo.preco_antigo,
            motivo: motivoAcao.trim(),
            estado: 'rollback',
            rollback_de: alvo.id,
          })
    exec
      .then(async () => {
        toast({
          title: tipo === 'rejeitar' ? 'Alteração rejeitada' : 'Rollback executado',
          description:
            tipo === 'rejeitar'
              ? 'O preço vigente não mudou — o registro fica na trilha com o motivo.'
              : 'Preço anterior restaurado como nova versão — histórico preservado (D4).',
        })
        setAcaoPend(null)
        setMotivoAcao('')
        await Promise.all([carregar(), carregarTrilha()])
      })
      .catch((e) => {
        toast({
          title: 'Ação não concluída',
          description: e instanceof Error ? e.message : 'Tente novamente.',
          variant: 'destructive',
        })
      })
      .finally(() => setSalvandoTrilha(false))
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
  // Emenda champion (22/10): busca inteligente — sem acento, minúsculas, em ID,
  // SKU, nome e linha ("hidrat" acha tudo com hidrat no nome).
  // ATENÇÃO: normalizar usa LOOP ASCII (sem regex com escapes \uXXXX) — a camada de
  // transporte do MCP corrompeu o range unicode na v0.0.144 (byte NUL no arquivo).
  function normalizar(v: string): string {
    const s = (v || '').toString().toLowerCase().normalize('NFD')
    let saida = ''
    for (const ch of s) {
      if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === ' ') saida += ch
    }
    return saida
  }
  function casaBusca(p: Produto, q: string): boolean {
    if (!q) return true
    const n = normalizar(q)
    return (
      normalizar(p.produto_id).includes(n) ||
      normalizar(p.sku).includes(n) ||
      normalizar(p.nome).includes(n) ||
      normalizar(p.linha).includes(n)
    )
  }
  // valor de ordenação por campo (números comparam numericamente)
  function valorOrdem(p: Produto, campo: string): string | number {
    switch (campo) {
      case 'preco_kg':
        return p.preco_kg ?? -1
      case 'lote_minimo':
        return p.lote_minimo ?? -1
      case 'versao':
        return p.versao ?? 0
      default:
        return normalizar(String((p as unknown as Record<string, unknown>)[campo] ?? ''))
    }
  }
  function ordenar<T>(
    lista: T[],
    ordens: { campo: string; dir: 'asc' | 'desc' }[],
    pegarValor: (item: T, campo: string) => string | number,
  ): T[] {
    if (ordens.length === 0) return lista
    const copia = [...lista]
    copia.sort((a, b) => {
      for (const o of ordens) {
        const va = pegarValor(a, o.campo)
        const vb = pegarValor(b, o.campo)
        if (va === vb) continue
        const menor = va < vb
        const resultado = (o.dir === 'asc' ? menor : !menor) ? -1 : 1
        return resultado
      }
      return 0
    })
    return copia
  }
  const visiveis = ordenar(
    produtos
      .filter((p) => p.status !== 'substituido')
      .filter((p) => visivelAoVendedor(p) || gestor)
      .filter((p) => casaBusca(p, busca)),
    ordens,
    valorOrdem,
  )
  // produtos aprovados para o seletor da trilha (busca pesquisável)
  const aprovadosSeletor = produtos
    .filter((p) => p.status === 'aprovado')
    .filter((p) => casaBusca(p, seletorTrilha))
  // trilha filtrada + ordenada (busca em produto, estado, aprovadores e motivo)
  const trilhaVisivel = ordenar(
    trilha.filter((t) => {
      if (!buscaTrilha) return true
      const n = normalizar(buscaTrilha)
      return (
        normalizar(t.produto_nome).includes(n) ||
        normalizar(t.produto_id).includes(n) ||
        normalizar(t.estado).includes(n) ||
        normalizar(t.aprovador1_nome).includes(n) ||
        normalizar(t.aprovador2_nome || '').includes(n) ||
        normalizar(t.motivo).includes(n)
      )
    }),
    ordensTrilha,
    (t, campo) => {
      switch (campo) {
        case 'preco_antigo':
          return t.preco_antigo ?? -1
        case 'preco_novo':
          return t.preco_novo ?? -1
        default:
          return normalizar(String((t as unknown as Record<string, unknown>)[campo] ?? ''))
      }
    },
  )
  // campos disponíveis para ordenação (Catálogo / Trilha)
  const CAMPOS_CATALOGO = [
    { valor: 'produto_id', rotulo: 'ID' },
    { valor: 'nome', rotulo: 'Produto' },
    { valor: 'linha', rotulo: 'Linha' },
    { valor: 'sku', rotulo: 'SKU' },
    { valor: 'preco_kg', rotulo: 'Preço/kg' },
    { valor: 'lote_minimo', rotulo: 'Lote mín.' },
  ]
  const CAMPOS_TRILHA = [
    { valor: 'produto_nome', rotulo: 'Produto' },
    { valor: 'preco_antigo', rotulo: 'Preço antigo' },
    { valor: 'preco_novo', rotulo: 'Preço novo' },
    { valor: 'estado', rotulo: 'Estado' },
  ]
  function alternarOrdem(
    campo: string,
    setOrdens: React.Dispatch<React.SetStateAction<{ campo: string; dir: 'asc' | 'desc' }[]>>,
  ) {
    setOrdens((atual) => {
      const existente = atual.find((o) => o.campo === campo)
      if (!existente) return [...atual, { campo, dir: 'asc' }]
      if (existente.dir === 'asc')
        return atual.map((o) => (o.campo === campo ? { campo, dir: 'desc' as const } : o))
      return atual.filter((o) => o.campo !== campo) // 3º clique remove
    })
  }
  function rotuloOrdem(
    ordens: { campo: string; dir: 'asc' | 'desc' }[],
    campos: { valor: string; rotulo: string }[],
  ): string {
    if (ordens.length === 0) return 'Ordem padrão (mais recentes)'
    return ordens
      .map(
        (o, i) =>
          `${i + 1}º ${campos.find((c) => c.valor === o.campo)?.rotulo ?? o.campo} ${o.dir === 'asc' ? '↑' : '↓'}`,
      )
      .join(' → ')
  }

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
              {/* Emendas champion (22/10): busca inteligente + ordenador multi-campo */}
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-8"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por ID, SKU, produto ou linha… (ex.: hidrat)"
                  />
                </div>
                <Select
                  value=""
                  onValueChange={(v) => {
                    if (v) alternarOrdem(v, setOrdens)
                  }}
                >
                  <SelectTrigger className="w-[220px]">
                    <ArrowUpDown className="mr-1 h-4 w-4" />
                    Ordenar por…
                  </SelectTrigger>
                  <SelectContent>
                    {CAMPOS_CATALOGO.map((c) => (
                      <SelectItem key={c.valor} value={c.valor}>
                        {c.rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {ordens.length > 0 && (
                  <>
                    <span className="text-xs text-muted-foreground">
                      {rotuloOrdem(ordens, CAMPOS_CATALOGO)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setOrdens([])}
                    >
                      <X className="mr-1 h-3 w-3" /> Limpar ordem
                    </Button>
                  </>
                )}
              </div>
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

            {/* T-F2-006 — Trilha de preço: duas aprovações, exceções e rollback */}
            {gestor && (
              <section id="trilha-preco" className="space-y-3 print:hidden">
                <h3 className="text-base font-semibold border-b pb-1">
                  Trilha de preço — duas aprovações, exceções e rollback (T-F2-006)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Toda alteração de preço passa por DUAS aprovações de pessoas distintas (D1: gestor
                  + admin; D2: sempre, sem faixa de valor). Com uma aprovação só, o catálogo segue
                  no preço antigo — o preço novo só fica disponível para consumo após a 2ª aprovação
                  (AC-011). Exceção de preço/piso: proposta pelo gestor, 2ª aprovação só pelo admin
                  (D3). Rollback restaura o preço anterior com motivo (D4). Sem vigência extra (D5).
                </p>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                  <div className="space-y-1">
                    <Label>Produto</Label>
                    {/* Emenda champion (22/10): seletor pesquisável — digite para filtrar */}
                    <Input
                      value={seletorTrilha}
                      onChange={(e) => setSeletorTrilha(e.target.value)}
                      placeholder="Digite para buscar o produto…"
                      className="mb-1"
                    />
                    <Select
                      value={formTrilha.produto_id || undefined}
                      onValueChange={(v) => setFormTrilha((f) => ({ ...f, produto_id: v }))}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione o produto" />
                      </SelectTrigger>
                      <SelectContent>
                        {aprovadosSeletor.length === 0 ? (
                          <p className="px-3 py-2 text-xs text-muted-foreground">
                            Nenhum produto encontrado — revise a busca.
                          </p>
                        ) : (
                          aprovadosSeletor.map((p) => (
                            <SelectItem key={p.produto_id} value={p.produto_id}>
                              {p.produto_id} — {p.nome}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>Preço novo (R$/kg)</Label>
                    <Input
                      inputMode="decimal"
                      value={formTrilha.preco_novo}
                      onChange={(e) => setFormTrilha((f) => ({ ...f, preco_novo: e.target.value }))}
                      placeholder="Ex.: 68,50"
                    />
                  </div>
                  <div className="space-y-1 md:col-span-2">
                    <Label>Motivo da alteração</Label>
                    <Input
                      value={formTrilha.motivo}
                      onChange={(e) => setFormTrilha((f) => ({ ...f, motivo: e.target.value }))}
                      placeholder="Mín. 10 caracteres — fica na auditoria"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={formTrilha.excecao}
                      onCheckedChange={(v) => setFormTrilha((f) => ({ ...f, excecao: v === true }))}
                    />
                    É exceção de preço/piso (2ª aprovação só pelo admin)
                  </label>
                  {formTrilha.excecao && (
                    <Input
                      className="max-w-[420px]"
                      value={formTrilha.excecao_motivo}
                      onChange={(e) =>
                        setFormTrilha((f) => ({ ...f, excecao_motivo: e.target.value }))
                      }
                      placeholder="Motivo da exceção (mín. 10)"
                    />
                  )}
                  <Button onClick={proporAlteracao} disabled={salvandoTrilha}>
                    Propor alteração (1ª aprovação)
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[220px] max-w-sm">
                    <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="pl-8"
                      value={buscaTrilha}
                      onChange={(e) => setBuscaTrilha(e.target.value)}
                      placeholder="Buscar na trilha (produto, estado, aprovador, motivo)…"
                    />
                  </div>
                  <Select
                    value=""
                    onValueChange={(v) => {
                      if (v) alternarOrdem(v, setOrdensTrilha)
                    }}
                  >
                    <SelectTrigger className="w-[200px]">
                      <ArrowUpDown className="mr-1 h-4 w-4" />
                      Ordenar por…
                    </SelectTrigger>
                    <SelectContent>
                      {CAMPOS_TRILHA.map((c) => (
                        <SelectItem key={c.valor} value={c.valor}>
                          {c.rotulo}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {ordensTrilha.length > 0 && (
                    <>
                      <span className="text-xs text-muted-foreground">
                        {rotuloOrdem(ordensTrilha, CAMPOS_TRILHA)}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => setOrdensTrilha([])}
                      >
                        <X className="mr-1 h-3 w-3" /> Limpar ordem
                      </Button>
                    </>
                  )}
                </div>
                {trilhaVisivel.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {trilha.length === 0
                      ? 'Nenhuma alteração de preço na trilha ainda.'
                      : 'Nenhum registro encontrado com essa busca.'}
                  </p>
                ) : (
                  <div className="border rounded-lg overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-muted/50">
                          <th className="text-left px-3 py-2 font-medium">Produto</th>
                          <th className="text-left px-3 py-2 font-medium">Preço (antigo → novo)</th>
                          <th className="text-left px-3 py-2 font-medium">Estado</th>
                          <th className="text-left px-3 py-2 font-medium">1ª aprovação</th>
                          <th className="text-left px-3 py-2 font-medium">2ª aprovação</th>
                          <th className="text-left px-3 py-2 font-medium">Motivo</th>
                          <th className="text-left px-3 py-2 font-medium">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trilhaVisivel.map((t) => (
                          <Fragment key={t.id}>
                            <tr className="border-t align-top">
                              <td className="px-3 py-2 font-medium">
                                {t.produto_nome || t.produto_id}
                              </td>
                              <td className="px-3 py-2">
                                R${' '}
                                {t.preco_antigo?.toLocaleString('pt-BR', {
                                  minimumFractionDigits: 2,
                                })}{' '}
                                → R${' '}
                                {t.preco_novo?.toLocaleString('pt-BR', {
                                  minimumFractionDigits: 2,
                                })}
                                {t.excecao && (
                                  <Badge variant="secondary" className="ml-1">
                                    exceção
                                  </Badge>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                <Badge
                                  variant={
                                    t.estado === 'vigente'
                                      ? 'default'
                                      : t.estado === 'rejeitado'
                                        ? 'destructive'
                                        : t.estado === 'rollback'
                                          ? 'outline'
                                          : 'secondary'
                                  }
                                >
                                  {t.estado}
                                </Badge>
                              </td>
                              <td className="px-3 py-2 text-xs">
                                {t.aprovador1_nome} ({t.aprovador1_papel})
                              </td>
                              <td className="px-3 py-2 text-xs">{t.aprovador2_nome || '—'}</td>
                              <td className="px-3 py-2 text-xs max-w-[220px]">
                                {t.motivo}
                                {t.excecao_motivo ? ` — ${t.excecao_motivo}` : ''}
                              </td>
                              <td className="px-3 py-2">
                                {t.estado === 'aguardando_2a_aprovacao' && (
                                  <div className="flex flex-wrap gap-1">
                                    <Button
                                      size="sm"
                                      className="h-7 text-xs"
                                      disabled={salvandoTrilha}
                                      onClick={() => aprovar2Preco(t)}
                                    >
                                      Aprovar (2ª)
                                    </Button>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 text-xs"
                                      onClick={() => setAcaoPend({ tipo: 'rejeitar', id: t.id })}
                                    >
                                      Rejeitar
                                    </Button>
                                  </div>
                                )}
                                {t.estado === 'vigente' && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs"
                                    onClick={() => setAcaoPend({ tipo: 'rollback', id: t.id })}
                                  >
                                    Rollback
                                  </Button>
                                )}
                              </td>
                            </tr>
                            {/* Emenda champion (26/10): campo de motivo NA PRÓPRIA LINHA —
                              o painel fixo no fim da seção não era percebido e o rollback
                              parecia "não fazer nada". Abre logo abaixo do botão clicado;
                              motivo continua obrigatório (mín. 10, fica na auditoria). */}
                            {acaoPend && acaoPend.id === t.id && (
                              <tr className="bg-muted/40">
                                <td colSpan={7} className="px-3 py-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium">
                                      {acaoPend.tipo === 'rejeitar'
                                        ? 'Motivo da rejeição'
                                        : 'Motivo do rollback'}{' '}
                                      (mín. 10):
                                    </span>
                                    <Input
                                      autoFocus
                                      className="max-w-[420px]"
                                      value={motivoAcao}
                                      onChange={(e) => setMotivoAcao(e.target.value)}
                                    />
                                    <Button
                                      size="sm"
                                      disabled={salvandoTrilha}
                                      onClick={confirmarAcao}
                                    >
                                      Confirmar
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setAcaoPend(null)
                                        setMotivoAcao('')
                                      }}
                                    >
                                      Cancelar
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* Cadastro — somente gestor/admin (RLS espelhada na UI) */}
            {gestor && (
              <section id="form-cadastro-produto" className="space-y-3 print:hidden">
                <h3 className="text-base font-semibold border-b pb-1">
                  {editandoId
                    ? 'Editar item (salvar registra o motivo na auditoria — histórico preservado)'
                    : 'Cadastrar novo item'}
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
        {/* T-F2-008 — Fila de pendências da calculadora (CA-2-023) + Exportação CSV (CA-2-024) */}
        {gestor && <PendenciasCalculadora />}
      </CardContent>
    </Card>
  )
}

// ===== T-F2-008 — Fila de pendências + Exportação CSV da trilha (gestor/admin) =====
// CA-2-023: fila com dono e motivo por item (sem SLA inventado — RN-2.021);
// CA-2-024: CSV sanitizado (sem ator_nome — decisão do champion 23/10).
// Rotas server-side (hooks fila_pendencias.js / exportar_trilha.js); provas fora da fila.
function PendenciasCalculadora() {
  const [itens, setItens] = useState<any[]>([])
  const [carregando, setCarregando] = useState(true)
  const [exportando, setExportando] = useState(false)
  // T-F2-008 fix (25/10): fetch relativo cai no servidor estático do preview (HTML, não
  // JSON) e o erro era engolido → usar o baseUrl do PocketBase que o app já usa
  const api = pb.baseUrl

  useEffect(() => {
    ;(async () => {
      try {
        const res = await fetch(api + '/fila-pendencias', {
          headers: { Authorization: pb.authStore.token },
        })
        if (res.ok) {
          const data = await res.json()
          setItens(data.itens || [])
        } else {
          setItens([])
        }
      } catch (err) {
        console.error('fila-pendencias: falha ao carregar', err)
        setItens([])
      } finally {
        setCarregando(false)
      }
    })()
  }, [])

  async function exportarCsv() {
    setExportando(true)
    try {
      const res = await fetch(api + '/exportar-trilha', {
        headers: { Authorization: pb.authStore.token },
      })
      if (!res.ok) throw new Error('falha')
      const data = await res.json()
      const blob = new Blob([data.csv || ''], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = data.arquivo || 'trilha.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Falha ao exportar a trilha — tente novamente.')
    } finally {
      setExportando(false)
    }
  }

  return (
    <section className="mt-8 border-t pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 className="text-base font-semibold border-b pb-1">
          Pendências da calculadora — dono e motivo (T-F2-008)
        </h3>
        <Button size="sm" variant="outline" onClick={exportarCsv} disabled={exportando}>
          {exportando ? 'Exportando…' : 'Exportar CSV da trilha'}
        </Button>
      </div>
      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando pendências…</p>
      ) : itens.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma pendência aberta fora dos pedidos de prova.
        </p>
      ) : (
        <div className="space-y-2">
          {itens.map((it, idx) => (
            <div key={idx} className="rounded border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-xs">
                  {it.superficie}
                </Badge>
                <span className="font-mono text-xs text-muted-foreground">{it.objeto}</span>
                <span className="text-xs text-amber-700">Dono: {it.dono}</span>
              </div>
              <p className="text-xs mt-1 text-muted-foreground">{it.motivo}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
