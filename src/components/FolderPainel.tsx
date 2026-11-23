/* T-F3-005 — Folder montado a partir dos blocos de conteúdo aprovado (SPEC-3-003).
   Gestor/admin monta, revisa/aprova e faz rollback; vendedor consulta a versão revisada.
   Regras que esta tela respeita:
     • o conteúdo NUNCA é editado aqui: a montagem congela o snapshot no servidor;
     • pendência nomeada diz o que falta e de quem é — bloco vazio não entra em silêncio;
     • aprovação exige motivo ≥10 e é BARRADA enquanto houver pendência bloqueante;
     • versão anterior nunca é apagada (retenção): vira "substituída".
   O que o gestor vê primeiro é o ESTADO REAL do folder, não a lista de campos. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import { toast } from '@/components/ui/use-toast'
import {
  AlertTriangle,
  Check,
  FileText,
  History,
  Layers,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'
import { BLOCOS_FOLDER } from '@/lib/conteudos'

type EstadoFolder = 'rascunho' | 'revisada' | 'substituida'

interface Pendencia {
  codigo: string
  rotulo: string
  bloqueia_aprovacao?: boolean
  dono?: string
}

interface BlocoSnapshot {
  bloco: string
  conteudo_id: string
  versao: number
  titulo: string
  corpo: string
  fonte: string
  vigencia_fim: string
  responsavel: string
}

interface LinhaSnapshot {
  linha: string
  total: number
  produtos: string[]
}

interface ProdutoSnapshot {
  produto_id: string
  nome: string
  linha: string
  unidade: string
}

interface Folder {
  id: string
  folder_id: string
  titulo: string
  estado: EstadoFolder
  versao: number
  folder_origem: string
  versao_anterior: string
  substituido_por: string
  rollback_de: string
  blocos: BlocoSnapshot[]
  linhas: LinhaSnapshot[]
  produtos: ProdutoSnapshot[]
  pendencias: Pendencia[]
  conteudo_recusado: { bloco: string; conteudo_id: string; motivo: string; dono: string }[]
  revisado_por: string
  revisado_em: string
  motivo: string
  observacoes: string
  created: string
  updated: string
}

const estadoLabel: Record<EstadoFolder, string> = {
  rascunho: 'Rascunho',
  revisada: 'Revisada e aprovada',
  substituida: 'Substituída por uma versão nova',
}

const estadoCor: Record<EstadoFolder, string> = {
  rascunho: 'bg-amber-100 text-amber-900 border-amber-300',
  revisada: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  substituida: 'bg-slate-100 text-slate-700 border-slate-300',
}

function lista<T>(v: unknown): T[] {
  // O PocketBase devolve JSONField como array, mas registros antigos podem vir como string.
  if (Array.isArray(v)) return v as T[]
  if (typeof v === 'string' && v.trim()) {
    try {
      const p = JSON.parse(v)
      return Array.isArray(p) ? (p as T[]) : []
    } catch {
      return []
    }
  }
  return []
}

function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

interface FolderPainelProps {
  onVoltar: () => void
}

export default function FolderPainel({ onVoltar }: FolderPainelProps) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [selecionado, setSelecionado] = useState<string>('')
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  // Motivo abre NA PRÓPRIA LINHA da ação clicada (lição v0.0.163), nunca em modal.
  const [acaoAberta, setAcaoAberta] = useState<'' | 'revisar' | 'nova_versao' | 'rollback'>('')
  const [motivo, setMotivo] = useState('')
  const [tituloNovo, setTituloNovo] = useState('')
  const [erroAcao, setErroAcao] = useState('')
  const podeOperar = podeVerTudo()

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const registros = await pb.collection('folders').getFullList<Folder>({ sort: '-created' })
      setFolders(registros)
      setSelecionado((atual) => {
        if (atual && registros.some((r) => r.id === atual)) return atual
        // Abre a versão vigente (não substituída) mais recente.
        const vigente = registros.find((r) => r.estado !== 'substituida')
        return (vigente || registros[0])?.id || ''
      })
    } catch {
      toast({
        title: 'Erro ao carregar folders',
        description: 'Não foi possível listar os folders montados.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const folder = useMemo(
    () => folders.find((f) => f.id === selecionado) || null,
    [folders, selecionado],
  )

  const blocos = useMemo(() => (folder ? lista<BlocoSnapshot>(folder.blocos) : []), [folder])
  const linhas = useMemo(() => (folder ? lista<LinhaSnapshot>(folder.linhas) : []), [folder])
  const produtos = useMemo(() => (folder ? lista<ProdutoSnapshot>(folder.produtos) : []), [folder])
  const pendencias = useMemo(() => (folder ? lista<Pendencia>(folder.pendencias) : []), [folder])
  const recusados = useMemo(
    () =>
      folder
        ? lista<{ bloco: string; conteudo_id: string; motivo: string; dono: string }>(
            folder.conteudo_recusado,
          )
        : [],
    [folder],
  )
  const bloqueantes = pendencias.filter((p) => p.bloqueia_aprovacao)
  const emConsulta = folder?.estado === 'substituida'

  function tituloDoBloco(bloco: string) {
    return BLOCOS_FOLDER.find((b) => b.bloco === bloco)?.titulo || bloco
  }

  async function montar() {
    setSalvando(true)
    try {
      await pb.collection('folders').create({
        titulo: tituloNovo.trim() || 'Folder comercial Florus',
      })
      setTituloNovo('')
      await carregar()
      toast({
        title: 'Folder montado',
        description: 'O folder foi montado com o conteúdo aprovado de hoje.',
      })
    } catch (e) {
      const msg = (e as { message?: string })?.message || 'Não foi possível montar o folder.'
      toast({ title: 'Montagem não concluída', description: msg, variant: 'destructive' })
    } finally {
      setSalvando(false)
    }
  }

  async function executarAcao() {
    if (!folder) return
    setErroAcao('')
    if (motivo.trim().length < 10) {
      setErroAcao('O motivo precisa de pelo menos 10 caracteres.')
      return
    }
    setSalvando(true)
    try {
      await pb.collection('folders').update(folder.id, { acao: acaoAberta, motivo: motivo.trim() })
      const rotulo =
        acaoAberta === 'revisar'
          ? 'Folder aprovado'
          : acaoAberta === 'nova_versao'
            ? 'Nova versão criada'
            : 'Rollback aplicado'
      setAcaoAberta('')
      setMotivo('')
      await carregar()
      toast({ title: rotulo, description: 'Registrado na auditoria com ator, data e motivo.' })
    } catch (e) {
      const msg = (e as { message?: string })?.message || 'A ação não foi concluída.'
      setErroAcao(msg)
    } finally {
      setSalvando(false)
    }
  }

  function abrirAcao(acao: 'revisar' | 'nova_versao' | 'rollback') {
    setAcaoAberta(acao)
    setMotivo('')
    setErroAcao('')
  }

  function imprimir() {
    window.print()
  }

  if (carregando) {
    return (
      <div className="container mx-auto max-w-5xl p-6">
        <p className="text-muted-foreground">Carregando folders...</p>
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Folder comercial</h1>
          <p className="text-sm text-muted-foreground">
            Montado a partir dos blocos de conteúdo aprovado e do catálogo vigente.
          </p>
        </div>
        <Button variant="outline" onClick={onVoltar}>
          Voltar
        </Button>
      </div>

      {/* ---------- MONTAGEM ---------- */}
      {podeOperar && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Montar um folder</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              O folder usa os blocos de folder que estão{' '}
              <strong>aprovados, com fonte e dentro da vigência</strong> e os produtos{' '}
              <strong>aprovados</strong> do catálogo. O que não estiver assim não entra e aparece
              como pendência com dono.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[240px] flex-1">
                <Label htmlFor="titulo-folder">Título do folder</Label>
                <Input
                  id="titulo-folder"
                  value={tituloNovo}
                  onChange={(e) => setTituloNovo(e.target.value)}
                  placeholder="Folder comercial Florus"
                />
              </div>
              <Button onClick={montar} disabled={salvando}>
                <Layers className="mr-2 h-4 w-4" />
                {salvando ? 'Montando...' : 'Montar folder'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {folders.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            Nenhum folder montado ainda.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ---------- SELETOR DE VERSÃO ---------- */}
          <Card>
            <CardContent className="pt-5">
              <div className="flex flex-wrap items-center gap-3">
                <Label htmlFor="sel-folder" className="text-sm">
                  Folder e versão
                </Label>
                <select
                  id="sel-folder"
                  className="rounded-md border bg-background px-3 py-2 text-sm"
                  value={selecionado}
                  onChange={(e) => {
                    setSelecionado(e.target.value)
                    setAcaoAberta('')
                    setErroAcao('')
                  }}
                >
                  {/* O seletor mostra só o que está EM CIRCULAÇÃO (rascunho/revisada).
                      Versão substituída — inclusive folder arquivado — não polui a escolha:
                      para consultar o histórico, a tabela "Versões deste folder" abaixo. */}
                  {folders
                    .filter((f) => f.estado !== 'substituida')
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.folder_id} · v{f.versao} · {estadoLabel[f.estado] || f.estado}
                      </option>
                    ))}
                </select>
              </div>
            </CardContent>
          </Card>

          {folder && (
            <>
              {/* ---------- AVISO DE CONSULTA ---------- */}
              {emConsulta && (
                <Card className="border-slate-300 bg-slate-50">
                  <CardContent className="flex items-start gap-3 pt-5">
                    <History className="mt-0.5 h-5 w-5 text-slate-600" />
                    <div>
                      <p className="font-medium text-slate-900">
                        {folder.substituido_por === 'ARQUIVADO'
                          ? 'Versão arquivada'
                          : 'Versão em consulta'}
                      </p>
                      <p className="text-sm text-slate-700">
                        {folder.substituido_por === 'ARQUIVADO' ? (
                          <>
                            Este folder foi retirado de circulação e não recebe alterações. O
                            conteúdo abaixo é o que ficou registrado.
                          </>
                        ) : (
                          <>
                            Esta versão foi substituída por{' '}
                            <span className="font-mono">
                              {folder.substituido_por || 'uma versão nova'}
                            </span>
                            . O conteúdo abaixo é o que ficou registrado — não é alterado.
                          </>
                        )}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* ---------- ESTADO ---------- */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">
                      Folder <span className="font-mono">{folder.folder_id}</span> · versão{' '}
                      {folder.versao}
                    </CardTitle>
                    <Badge className={estadoCor[folder.estado]}>
                      {estadoLabel[folder.estado] || folder.estado}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>
                    <span className="text-muted-foreground">Título:</span> {folder.titulo || '—'}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Montado em:</span>{' '}
                    {dataBR(folder.created)}
                    {folder.revisado_em && (
                      <>
                        {' · '}
                        <span className="text-muted-foreground">Aprovado em:</span>{' '}
                        {dataBR(folder.revisado_em)} por {folder.revisado_por || '—'}
                      </>
                    )}
                  </p>
                  {folder.rollback_de && (
                    <p className="text-amber-800">
                      Rollback: o conteúdo foi restaurado de{' '}
                      <span className="font-mono">{folder.rollback_de}</span>.
                    </p>
                  )}
                  <p>
                    <span className="text-muted-foreground">Conteúdo neste folder:</span>{' '}
                    {blocos.length} bloco(s), {produtos.length} produto(s) em {linhas.length}{' '}
                    linha(s).
                  </p>
                </CardContent>
              </Card>

              {/* ---------- AÇÕES ---------- */}
              {podeOperar && !emConsulta && (
                <Card className="border-primary/30 bg-muted/30">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">Ações do folder {folder.folder_id}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Aprovar libera a versão para envio. Nova versão remonta o conteúdo das fontes
                      atuais, preservando esta. Rollback devolve o conteúdo da última versão
                      aprovada.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => abrirAcao('revisar')}
                        disabled={folder.estado === 'revisada' || bloqueantes.length > 0}
                        title={
                          bloqueantes.length > 0
                            ? `Resolva ${bloqueantes.length} pendência(s) antes de aprovar`
                            : 'Aprovar este folder'
                        }
                      >
                        <Check className="mr-2 h-4 w-4" />
                        Aprovar folder
                      </Button>
                      <Button variant="outline" onClick={() => abrirAcao('nova_versao')}>
                        <RefreshCw className="mr-2 h-4 w-4" />
                        Nova versão
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => abrirAcao('rollback')}
                        disabled={!folder.folder_origem}
                      >
                        <History className="mr-2 h-4 w-4" />
                        Rollback
                      </Button>
                      <Button variant="secondary" onClick={imprimir}>
                        <Printer className="mr-2 h-4 w-4" />
                        Imprimir / Salvar PDF
                      </Button>
                    </div>
                    {bloqueantes.length > 0 && (
                      <p className="flex items-start gap-2 text-sm text-amber-800">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        Aprovar fica bloqueado enquanto houver pendência. Veja a lista abaixo.
                      </p>
                    )}

                    {/* motivo na própria linha da ação clicada */}
                    {acaoAberta && (
                      <div className="space-y-2 rounded-md border bg-background p-3">
                        <Label htmlFor="motivo-acao">
                          Motivo{' '}
                          <span className="font-normal text-muted-foreground">
                            (obrigatório, mínimo 10 caracteres — fica na auditoria)
                          </span>
                        </Label>
                        <Textarea
                          id="motivo-acao"
                          value={motivo}
                          onChange={(e) => setMotivo(e.target.value)}
                          rows={2}
                          placeholder="Explique o motivo desta ação"
                        />
                        {erroAcao && <p className="text-sm text-destructive">{erroAcao}</p>}
                        <div className="flex gap-2">
                          <Button onClick={executarAcao} disabled={salvando}>
                            {salvando ? 'Salvando...' : 'Confirmar'}
                          </Button>
                          <Button variant="ghost" onClick={() => setAcaoAberta('')}>
                            <X className="mr-1 h-4 w-4" />
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* ---------- PENDÊNCIAS ---------- */}
              <Card className={bloqueantes.length > 0 ? 'border-amber-300' : undefined}>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <AlertTriangle className="h-4 w-4" />
                    Pendências deste folder ({pendencias.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {pendencias.length === 0 ? (
                    <p className="text-sm text-emerald-700">
                      Nenhuma pendência: todo o conteúdo necessário entrou no folder.
                    </p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {pendencias.map((p, i) => (
                        <li key={`${p.codigo}-${i}`} className="flex items-start gap-2">
                          <Badge
                            variant={p.bloqueia_aprovacao ? 'destructive' : 'secondary'}
                            className="mt-0.5 shrink-0"
                          >
                            {p.bloqueia_aprovacao ? 'bloqueia' : 'aviso'}
                          </Badge>
                          <span>
                            {p.rotulo}
                            {p.dono ? (
                              <span className="text-muted-foreground"> — dono: {p.dono}</span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {recusados.length > 0 && (
                    <>
                      <Separator className="my-3" />
                      <p className="mb-1 text-xs font-medium uppercase text-muted-foreground">
                        Conteúdo que ficou de fora
                      </p>
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        {recusados.map((r, i) => (
                          <li key={`${r.bloco}-${i}`}>
                            {r.bloco} ({r.conteudo_id}): {r.motivo}
                            {r.dono ? ` — dono: ${r.dono}` : ''}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* ---------- DOCUMENTO ---------- */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FileText className="h-4 w-4" />
                      Folder {folder.folder_id}
                    </CardTitle>
                    <Button variant="outline" size="sm" onClick={imprimir}>
                      <Printer className="mr-2 h-4 w-4" />
                      Imprimir / Salvar PDF
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {blocos.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Este folder não tem nenhum bloco aprovado ainda. As pendências acima dizem o
                      que falta e de quem é cada uma.
                    </p>
                  ) : (
                    blocos.map((b) => (
                      <section key={b.conteudo_id} className="space-y-1">
                        <h3 className="text-sm font-semibold uppercase tracking-wide">
                          {b.titulo || tituloDoBloco(b.bloco)}
                        </h3>
                        <p className="whitespace-pre-line text-sm">{b.corpo}</p>
                        <p className="text-xs text-muted-foreground">
                          Fonte: {b.fonte || '—'}
                          {b.vigencia_fim ? ` · vigente até ${dataBR(b.vigencia_fim)}` : ''}
                        </p>
                      </section>
                    ))
                  )}

                  {linhas.length > 0 && (
                    <>
                      <Separator />
                      <section className="space-y-2">
                        <h3 className="text-sm font-semibold uppercase tracking-wide">
                          Linhas de produto
                        </h3>
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b text-left">
                              <th className="py-1">Linha</th>
                              <th className="py-1">Produtos aprovados</th>
                            </tr>
                          </thead>
                          <tbody>
                            {linhas.map((l) => (
                              <tr key={l.linha} className="border-b last:border-0">
                                <td className="py-1 font-medium">{l.linha}</td>
                                <td className="py-1">{l.total}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <p className="text-xs text-muted-foreground">
                          Só produtos aprovados e vigentes do catálogo entram nesta lista.
                        </p>
                      </section>
                    </>
                  )}

                  {produtos.length > 0 && (
                    <>
                      <Separator />
                      <section className="space-y-2">
                        <h3 className="text-sm font-semibold uppercase tracking-wide">
                          Produtos em destaque ({produtos.length})
                        </h3>
                        <div className="max-h-64 overflow-y-auto rounded border">
                          <table className="w-full text-sm">
                            <thead className="sticky top-0 bg-muted">
                              <tr className="text-left">
                                <th className="px-2 py-1">ID</th>
                                <th className="px-2 py-1">Produto</th>
                                <th className="px-2 py-1">Linha</th>
                              </tr>
                            </thead>
                            <tbody>
                              {produtos.map((p) => (
                                <tr key={p.produto_id} className="border-t">
                                  <td className="px-2 py-1 font-mono text-xs">{p.produto_id}</td>
                                  <td className="px-2 py-1">{p.nome}</td>
                                  <td className="px-2 py-1">{p.linha}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* ---------- VERSÕES ---------- */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <History className="h-4 w-4" />
                    Versões deste folder
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-muted">
                        <tr className="text-left">
                          <th className="px-2 py-1">Folder</th>
                          <th className="px-2 py-1">Versão</th>
                          <th className="px-2 py-1">Estado</th>
                          <th className="px-2 py-1">Aprovado em</th>
                        </tr>
                      </thead>
                      <tbody>
                        {folders
                          .filter((f) => {
                            const raiz = folder.folder_origem || folder.folder_id
                            return f.folder_id === raiz || f.folder_origem === raiz
                          })
                          .sort((a, b) => b.versao - a.versao)
                          .map((f) => (
                            <tr
                              key={f.id}
                              className={`cursor-pointer border-t hover:bg-muted/50 ${
                                f.id === folder.id ? 'bg-primary/5 font-medium' : ''
                              }`}
                              onClick={() => {
                                setSelecionado(f.id)
                                setAcaoAberta('')
                                setErroAcao('')
                              }}
                            >
                              <td className="px-2 py-1 font-mono text-xs">{f.folder_id}</td>
                              <td className="px-2 py-1">v{f.versao}</td>
                              <td className="px-2 py-1">{estadoLabel[f.estado] || f.estado}</td>
                              <td className="px-2 py-1">{dataBR(f.revisado_em)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Versões anteriores nunca são apagadas: ficam para consulta e auditoria.
                  </p>
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  )
}
