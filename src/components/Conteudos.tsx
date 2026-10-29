/* T-F3-001 — Conteúdos: blocos aprovados da proposta e do folder (SPEC-3-001).
   Gestor/admin cadastra, edita e aprova (motivo obrigatório ≥10, auditado); vendedor
   consulta SOMENTE blocos aprovados e sem pendência (RLS server-side + espelho na UI).
   RN-3.003: bloco aprovado não é editado no lugar — "Nova versão" parte da vigente e a
   anterior passa a "Substituído pelo conteúdo X" (histórico preservado).
   Lição v0.0.163: campo de motivo abre NA PRÓPRIA LINHA do botão clicado.
   Emenda 28/10 (autorizada pelo champion): (a) selo com COR SEMÂNTICA — verde aprovado,
   âmbar pendente, cinza rascunho/substituído (o --primary deste tema é quase preto, então
   "aprovado" saía preto); (b) confirmação NA PRÓPRIA LINHA do bloco, além do toast. */

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { History, Pencil, Plus, X } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'
import {
  BLOCOS_FOLDER,
  BLOCOS_PROPOSTA,
  FONTES_CONTEUDO,
  VIGENCIA_PADRAO,
  rotuloPendenciaConteudo,
  visivelAoVendedorConteudo,
  type Conteudo,
  type TipoConteudo,
} from '@/lib/conteudos'

/* T-F3-002: campos de conferência adicionados à coleção (migration 0034) e espelhados
   aqui — a interface Conteudo abaixo os declara como opcionais para não quebrar os
   registros antigos que ainda não os têm. */
interface ConteudoComConferencia extends Conteudo {
  conferencia?: string
  fonte_ref?: string
  conferido_por?: string
  conferido_em?: string
  divergencias?: string[]
  exige_assinatura?: boolean
}

interface Formulario {
  id: string // id do registro em edição ('' = novo)
  bloco: string
  titulo: string
  corpo: string
  fonte: string
  vigencia_fim: string
  versao_anterior: string
  // T-F3-002 (CA-3-004/CA-3-006): onde o texto está na fonte + estado da conferência.
  fonte_ref: string
  conferencia: string
}

const FORM_VAZIO: Formulario = {
  id: '',
  bloco: '',
  titulo: '',
  corpo: '',
  fonte: '',
  vigencia_fim: VIGENCIA_PADRAO,
  versao_anterior: '',
  fonte_ref: '',
  conferencia: 'nao_conferido',
}

/** Emenda 28/10 — status legível de relance (o selo padrão herdava --primary quase preta). */
function corDoStatus(status: Conteudo['status']): string {
  if (status === 'aprovado') return 'border-transparent bg-emerald-600 text-white'
  if (status === 'pendente_aprovacao') return 'border-transparent bg-amber-500 text-black'
  if (status === 'substituido') return 'border-transparent bg-neutral-300 text-neutral-600'
  return 'border-transparent bg-neutral-200 text-neutral-700'
}

function rotuloDoStatus(status: Conteudo['status']): string {
  if (status === 'aprovado') return '✓ aprovado'
  if (status === 'pendente_aprovacao') return 'pendente'
  return status
}

export default function Conteudos({ onVoltar }: { onVoltar: () => void }) {
  const gestor = podeVerTudo()
  const [itens, setItens] = useState<ConteudoComConferencia[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(false)
  const [tipo, setTipo] = useState<TipoConteudo>('proposta')
  const [form, setForm] = useState<Formulario>(FORM_VAZIO)
  const [motivo, setMotivo] = useState('')
  const [aprovandoId, setAprovandoId] = useState<string | null>(null)
  const [motivoAprovacao, setMotivoAprovacao] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [historicoBloco, setHistoricoBloco] = useState<string | null>(null)
  // Emenda 28/10 (champion): a confirmação tem de aparecer NA PRÓPRIA LINHA do bloco.
  // O toast do canto da tela passava despercebido ("não achei mensagem de bloco aprovado").
  const [confirmacaoBloco, setConfirmacaoBloco] = useState<{
    bloco: string
    titulo: string
    texto: string
    tipo: 'sucesso' | 'erro'
  } | null>(null)

  async function carregar() {
    setCarregando(true)
    try {
      const lista = await pb.collection('conteudos').getFullList<ConteudoComConferencia>({
        sort: 'tipo,ordem,versao',
      })
      setItens(lista)
      setErro(false)
    } catch (e) {
      setErro(true)
      toast({
        title: 'Erro ao carregar os conteúdos',
        description: e instanceof Error ? e.message : 'Confirme sua permissão e tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
  }, [])

  const blocos = tipo === 'folder' ? BLOCOS_FOLDER : BLOCOS_PROPOSTA

  /** Versões de cada bloco do tipo ativo (mais recente primeiro). */
  const versoesPorBloco = useMemo(() => {
    const mapa: Record<string, Conteudo[]> = {}
    for (const b of blocos) {
      mapa[b.bloco] = itens
        .filter((i) => i.tipo === tipo && i.bloco === b.bloco)
        .sort((a, b2) => (b2.versao || 1) - (a.versao || 1))
    }
    return mapa
  }, [itens, tipo, blocos])

  function abrirNovo(bloco: string, titulo: string) {
    setForm({ ...FORM_VAZIO, bloco, titulo, vigencia_fim: VIGENCIA_PADRAO })
    setMotivo('')
    setConfirmacaoBloco(null)
  }

  function abrirEdicao(c: Conteudo) {
    setForm({
      id: c.id || '',
      bloco: c.bloco,
      titulo: c.titulo,
      corpo: c.corpo,
      fonte: c.fonte,
      vigencia_fim: (c.vigencia_fim || '').slice(0, 10) || VIGENCIA_PADRAO,
      versao_anterior: c.versao_anterior || '',
      fonte_ref: c.fonte_ref || '',
      conferencia: c.conferencia || 'nao_conferido',
    })
    setMotivo('')
  }

  function abrirNovaVersao(c: Conteudo, titulo: string) {
    setForm({
      id: '',
      bloco: c.bloco,
      titulo: c.titulo || titulo,
      corpo: c.corpo,
      fonte: c.fonte,
      vigencia_fim: (c.vigencia_fim || '').slice(0, 10) || VIGENCIA_PADRAO,
      versao_anterior: c.conteudo_id,
      fonte_ref: c.fonte_ref || '',
      conferencia: c.conferencia || 'nao_conferido',
    })
    setMotivo('')
    setConfirmacaoBloco(null)
  }

  async function salvar(aprovar: boolean) {
    if (!form.bloco) {
      toast({ title: 'Escolha o bloco', variant: 'destructive' })
      return
    }
    if (!form.corpo.trim()) {
      toast({
        title: 'Corpo do bloco vazio',
        description: 'O texto do bloco é campo mínimo — sem ele o bloco fica pendente (RN-3.001).',
        variant: 'destructive',
      })
      return
    }
    if (aprovar && motivo.trim().length < 10) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Aprovar exige motivo com pelo menos 10 caracteres (auditoria).',
        variant: 'destructive',
      })
      return
    }
    setSalvando(true)
    try {
      const auth = pb.authStore.model as { id?: string; name?: string; email?: string } | null
      const corpo: Record<string, unknown> = {
        tipo,
        bloco: form.bloco,
        titulo: form.titulo.trim(),
        corpo: form.corpo,
        fonte: form.fonte,
        vigencia_fim: form.vigencia_fim ? `${form.vigencia_fim} 00:00:00.000Z` : '',
        status: aprovar ? 'aprovado' : 'rascunho',
        versao_anterior: form.versao_anterior,
        responsavel_id: auth?.id || '',
        responsavel_nome: auth?.name || auth?.email || '',
        // T-F3-002: a conferência contra a fonte declarada é condição para aprovar.
        fonte_ref: form.fonte_ref.trim(),
        conferencia: form.conferencia || 'nao_conferido',
      }
      // divergências só vão quando existirem: lista vazia por padrão (o servidor recusa
      // aprovar com divergência registrada — CA-3-004).
      if (form.conferencia === 'divergente') {
        corpo.divergencias = JSON.stringify([
          `Divergência registrada na conferência — ${form.fonte_ref || 'fonte não detalhada'}`,
        ])
      }
      if (motivo.trim()) corpo.motivo = motivo.trim()
      if (form.id) {
        await pb.collection('conteudos').update(form.id, corpo)
      } else {
        await pb.collection('conteudos').create(corpo)
      }
      // Emenda 28/10: confirmação na própria linha do bloco (o toast continuava existindo,
      // mas no canto inferior da janela ficava fora do campo de visão de quem acabou de salvar).
      setConfirmacaoBloco({
        bloco: form.bloco,
        tipo: 'sucesso',
        /* O título precisa dizer o que ACONTECEU — "rascunho salvo" não é "aprovado"
           (achado na prova da própria emenda, v0.0.170). */
        titulo: aprovar ? 'Bloco aprovado' : 'Rascunho salvo',
        texto: aprovar
          ? 'Visível ao vendedor a partir de agora, com ator, data e versão registrados.'
          : 'Aprove quando o texto estiver fechado para liberar ao vendedor.',
      })
      toast({
        title: aprovar ? 'Bloco aprovado' : 'Bloco salvo',
        description: aprovar
          ? 'Visível ao vendedor a partir de agora, com ator, data e versão registrados.'
          : 'Bloco salvo. Aprove quando o texto estiver fechado para liberá-lo ao vendedor.',
      })
      setForm(FORM_VAZIO)
      setMotivo('')
      await carregar()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Tente novamente.'
      setConfirmacaoBloco({
        bloco: form.bloco,
        tipo: 'erro',
        titulo: 'Não foi possível salvar',
        texto: msg,
      })
      toast({
        title: 'Erro ao salvar o bloco',
        description: msg,
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  async function aprovar(c: Conteudo) {
    if (motivoAprovacao.trim().length < 10) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Aprovar exige motivo com pelo menos 10 caracteres (auditoria).',
        variant: 'destructive',
      })
      return
    }
    setSalvando(true)
    try {
      await pb.collection('conteudos').update(c.id as string, {
        status: 'aprovado',
        motivo: motivoAprovacao.trim(),
      })
      setConfirmacaoBloco({
        bloco: c.bloco,
        tipo: 'sucesso',
        titulo: 'Bloco aprovado',
        texto: `${c.conteudo_id} aprovado — o vendedor passa a ver esta versão.`,
      })
      toast({
        title: 'Bloco aprovado',
        description: `${c.conteudo_id} aprovado — o vendedor passa a ver esta versão.`,
      })
      setAprovandoId(null)
      setMotivoAprovacao('')
      await carregar()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Tente novamente.'
      setConfirmacaoBloco({
        bloco: c.bloco,
        tipo: 'erro',
        titulo: 'Não foi possível aprovar',
        texto: msg,
      })
      toast({
        title: 'Erro ao aprovar',
        description: msg,
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  function explicarRemocao() {
    /* RN-3.004: exclusão é bloqueada no servidor — o caminho é substituição com trilha. */
    toast({
      title: 'Exclusão bloqueada (retenção)',
      description:
        'Para tirar um bloco de cena, crie a nova versão com o texto revisado — a anterior fica marcada como substituída e o histórico é preservado.',
    })
  }

  return (
    <Card className="w-full max-w-6xl mx-auto">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Conteúdos da proposta e do folder</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Blocos versionados com fonte, vigência e responsável. Só bloco{' '}
              <strong>aprovado</strong> chega ao vendedor.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={tipo} onValueChange={(v) => setTipo(v as TipoConteudo)}>
              <SelectTrigger className="w-[180px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="proposta">Proposta ({BLOCOS_PROPOSTA.length} blocos)</SelectItem>
                <SelectItem value="folder">Folder ({BLOCOS_FOLDER.length} blocos)</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="ghost" onClick={onVoltar}>
              Voltar
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {erro && (
          <p className="text-sm text-destructive">
            Não foi possível carregar os conteúdos. Confirme seu papel e tente novamente — não use
            esta tela para decidir sem a lista visível.
          </p>
        )}
        {carregando ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="space-y-3">
            {blocos.map((b) => {
              const versoes = versoesPorBloco[b.bloco] || []
              const vigente = versoes.find((v) => v.status !== 'substituido')
              const visivel = vigente ? visivelAoVendedorConteudo(vigente) : false
              const pendencias = vigente ? vigente.pendencias || [] : []
              const emEdicao = !!form.bloco && form.bloco === b.bloco
              return (
                <div key={b.bloco} className="rounded-lg border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{b.titulo}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {b.bloco}
                      </Badge>
                      {vigente ? (
                        /* Emenda 28/10 (champion): cor SEMÂNTICA no selo. O tema deste projeto
                           tem --primary quase preta, então "aprovado" em default saía preto e não
                           se distinguia de nada — o champion procurou um selo verde e não existia.
                           Verde = aprovado · âmbar = pendente · cinza = rascunho/substituído. */
                        <Badge className={corDoStatus(vigente.status)}>
                          {rotuloDoStatus(vigente.status)}
                        </Badge>
                      ) : (
                        <Badge variant="outline">sem versão</Badge>
                      )}
                      {vigente && (
                        <span className="text-xs text-muted-foreground">
                          v{vigente.versao} · {vigente.conteudo_id}
                        </span>
                      )}
                    </div>
                    {gestor && (
                      <div className="flex items-center gap-1">
                        {/* Editar só em bloco NÃO aprovado: aprovado muda por "Nova versão"
                            (o servidor recusa edição no lugar — RN-3.003). */}
                        {vigente && vigente.status !== 'aprovado' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => abrirEdicao(vigente)}
                          >
                            <Pencil className="h-3.5 w-3.5 mr-1" />
                            Editar
                          </Button>
                        )}
                        {/* "Nova versão" só quando já existe versão APROVADA — é ela que
                            precisa ser substituída com trilha. Sem versão nenhuma, o
                            caminho é "Cadastrar". Com versão pendente/rascunho, o caminho
                            é "Editar" (evita o bloqueio de duplicidade tipo+bloco). */}
                        {vigente && vigente.status === 'aprovado' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => abrirNovaVersao(vigente, b.titulo)}
                          >
                            <History className="h-3.5 w-3.5 mr-1" />
                            Nova versão
                          </Button>
                        )}
                        {!vigente && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => abrirNovo(b.bloco, b.titulo)}
                          >
                            <Plus className="h-3.5 w-3.5 mr-1" />
                            Cadastrar
                          </Button>
                        )}
                        {versoes.length > 1 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() =>
                              setHistoricoBloco(historicoBloco === b.bloco ? null : b.bloco)
                            }
                          >
                            {historicoBloco === b.bloco
                              ? 'Ocultar histórico'
                              : `Histórico (${versoes.length})`}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Emenda 28/10: confirmação NA LINHA do bloco — o champion não encontrava
                      a mensagem porque o toast nasce no canto inferior da janela. */}
                  {confirmacaoBloco && confirmacaoBloco.bloco === b.bloco && (
                    <div
                      className={
                        confirmacaoBloco.tipo === 'sucesso'
                          ? 'flex items-start justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900'
                          : 'flex items-start justify-between gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900'
                      }
                    >
                      <span>
                        <strong>
                          {confirmacaoBloco.tipo === 'sucesso' ? '✓ ' : '✕ '}
                          {confirmacaoBloco.titulo}
                        </strong>{' '}
                        — {confirmacaoBloco.texto}
                      </span>
                      <button
                        type="button"
                        className="text-current opacity-60 hover:opacity-100"
                        onClick={() => setConfirmacaoBloco(null)}
                        aria-label="Fechar aviso"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {vigente ? (
                    <div className="space-y-1">
                      <p className="text-sm whitespace-pre-wrap">
                        {vigente.corpo ? vigente.corpo : '— sem texto (bloco pendente) —'}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Fonte: {vigente.fonte || '—'} · Vigência:{' '}
                        {(vigente.vigencia_fim || '').slice(0, 10) || '—'} · Responsável:{' '}
                        {vigente.responsavel_nome || '—'}
                        {visivel ? ' · visível ao vendedor' : ' · NÃO visível ao vendedor'}
                      </p>
                      {/* T-F3-002: conferência visível na linha — é o que permite aprovar. */}
                      <p className="text-xs">
                        <span className="text-muted-foreground">Conferência: </span>
                        {vigente.conferencia === 'conferido' ? (
                          <strong className="text-emerald-700">✓ conferido com a fonte</strong>
                        ) : vigente.conferencia === 'divergente' ? (
                          <strong className="text-destructive">
                            ✕ divergente — reconciliação aberta
                          </strong>
                        ) : (
                          <strong className="text-amber-700">pendente — ainda não conferido</strong>
                        )}
                        {vigente.fonte_ref ? ` · ${vigente.fonte_ref}` : ''}
                        {vigente.conferido_por ? ` · por ${vigente.conferido_por}` : ''}
                        {vigente.exige_assinatura ? ' · exige assinatura do cliente' : ''}
                      </p>
                      {pendencias.length > 0 && (
                        <p className="text-xs text-amber-700">
                          Pendências: {pendencias.map(rotuloPendenciaConteudo).join(' · ')}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {gestor
                        ? 'Bloco ainda sem versão — cadastre o texto, a fonte e a vigência.'
                        : 'Nenhum texto aprovado para este bloco até o momento.'}
                    </p>
                  )}

                  {/* Aprovação: só quando o bloco está COMPLETO (sem pendências). Bloco com
                      pendência é recusado pelo servidor (RN-3.001/3.002) — mostrar o botão
                      antes disso só gera erro. Motivo abre NA PRÓPRIA LINHA (lição v0.0.163). */}
                  {gestor &&
                    vigente &&
                    vigente.status !== 'aprovado' &&
                    pendencias.length === 0 &&
                    vigente.conferencia === 'conferido' &&
                    aprovandoId !== vigente.id && (
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          setAprovandoId(vigente.id as string)
                          setMotivoAprovacao('')
                        }}
                      >
                        Aprovar este bloco
                      </Button>
                    )}
                  {gestor && vigente && vigente.status !== 'aprovado' && pendencias.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Para liberar a aprovação: clique em <strong>Editar</strong>, escreva o texto e
                      escolha a fonte.
                    </p>
                  )}
                  {gestor &&
                    vigente &&
                    vigente.status !== 'aprovado' &&
                    pendencias.length === 0 &&
                    vigente.conferencia !== 'conferido' && (
                      <p className="text-xs text-amber-700">
                        Falta <strong>conferir contra a fonte</strong> (e dizer onde o texto está
                        nela): clique em <strong>Editar</strong>, preencha a conferência e salve. Só
                        então a aprovação fica liberada (CA-3-004/CA-3-006).
                      </p>
                    )}
                  {gestor && vigente && aprovandoId === vigente.id && (
                    <div className="flex flex-wrap items-end gap-2 rounded-md bg-muted/60 p-2">
                      <div className="flex-1 min-w-[240px] space-y-1">
                        <Label className="text-xs">Motivo da aprovação (mín. 10)</Label>
                        <Input
                          autoFocus
                          value={motivoAprovacao}
                          onChange={(e) => setMotivoAprovacao(e.target.value)}
                          placeholder="Ex.: texto conferido com o comercial em 28/10"
                        />
                      </div>
                      <Button size="sm" onClick={() => aprovar(vigente)} disabled={salvando}>
                        Confirmar aprovação
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setAprovandoId(null)
                          setMotivoAprovacao('')
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}

                  {historicoBloco === b.bloco && (
                    <div className="rounded-md border bg-muted/30 p-2 space-y-1">
                      {versoes.map((v) => (
                        <p key={v.id} className="text-xs">
                          <span className="font-mono">{v.conteudo_id}</span> · v{v.versao} ·{' '}
                          {v.status}
                          {v.substituido_por ? ` · substituído por ${v.substituido_por}` : ''} ·{' '}
                          {(v.updated || v.created || '').slice(0, 10)} ·{' '}
                          {v.responsavel_nome || '—'}
                        </p>
                      ))}
                    </div>
                  )}

                  {emEdicao && (
                    <div className="rounded-md border border-primary/40 bg-muted/40 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium">
                          {form.id ? 'Editar bloco' : 'Nova versão do bloco'}
                          {form.versao_anterior
                            ? ` (substitui ${form.versao_anterior} ao aprovar)`
                            : ''}
                        </p>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7"
                          onClick={() => {
                            setForm(FORM_VAZIO)
                            setMotivo('')
                          }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Título</Label>
                        <Input
                          value={form.titulo}
                          onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Texto do bloco</Label>
                        <Textarea
                          rows={5}
                          value={form.corpo}
                          onChange={(e) => setForm({ ...form, corpo: e.target.value })}
                          placeholder="Texto aprovado que entra na proposta/folder…"
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Fonte</Label>
                          <Select
                            value={form.fonte}
                            onValueChange={(v) => setForm({ ...form, fonte: v })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Selecione a fonte" />
                            </SelectTrigger>
                            <SelectContent>
                              {FONTES_CONTEUDO.map((f) => (
                                <SelectItem key={f} value={f}>
                                  {f}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {/* Emenda 29/10 (achado do champion no teste): o Select não tinha
                              como voltar atrás — uma vez escolhida, a fonte não saía mais.
                              Botão explícito de limpar, visível só quando há seleção. */}
                          {form.fonte && (
                            <button
                              type="button"
                              className="text-xs text-muted-foreground underline hover:text-foreground"
                              onClick={() => setForm({ ...form, fonte: '' })}
                            >
                              Limpar seleção
                            </button>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Vigência até</Label>
                          <Input
                            type="date"
                            value={form.vigencia_fim}
                            onChange={(e) => setForm({ ...form, vigencia_fim: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          {/* Emenda 29/10: o rótulo antigo ("Motivo (mín. 10 para aprovar)")
                              deixava dúvida se era obrigatório também no rascunho. */}
                          <Label className="text-xs">
                            Motivo (opcional em "Salvar rascunho" · obrigatório, mín. 10, em "Salvar
                            e aprovar")
                          </Label>
                          <Input
                            value={motivo}
                            onChange={(e) => setMotivo(e.target.value)}
                            placeholder="Ex.: texto revisado pelo comercial"
                          />
                        </div>
                      </div>
                      {/* T-F3-002 (CA-3-004/CA-3-006): conferência contra a fonte é o que
                          separa "texto bonito" de "texto conferido" — a aprovação depende dela. */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">
                            Onde está na fonte (obrigatório para aprovar)
                          </Label>
                          <Input
                            value={form.fonte_ref}
                            onChange={(e) => setForm({ ...form, fonte_ref: e.target.value })}
                            placeholder="Ex.: Proposta 2026-0212 — seção PAGAMENTO"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Conferência contra a fonte</Label>
                          <Select
                            value={form.conferencia}
                            onValueChange={(v) => setForm({ ...form, conferencia: v })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="nao_conferido">Não conferido</SelectItem>
                              <SelectItem value="conferido">
                                Conferido — confere com a fonte
                              </SelectItem>
                              <SelectItem value="divergente">
                                Divergente — abrir reconciliação
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" onClick={() => salvar(false)} disabled={salvando}>
                          Salvar rascunho
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => salvar(true)}
                          disabled={salvando}
                        >
                          Salvar e aprovar
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {gestor && (
          <div className="rounded-lg border border-dashed p-3 space-y-2">
            <p className="text-sm font-semibold">Estrutura aprovada</p>
            <p className="text-xs text-muted-foreground">
              {BLOCOS_PROPOSTA.length} blocos de proposta e {BLOCOS_FOLDER.length} de folder,
              liberados pelo champion em 28/10. A expansão para novos blocos só entra após novo
              aceite (SPEC-3-001).
            </p>
            <Button variant="outline" size="sm" onClick={explicarRemocao}>
              Como remover um bloco de cena
            </Button>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Aprovação e edição ficam registradas na auditoria com ator, papel, data e versão. A
          exclusão é bloqueada no servidor (retenção) — o bloco sai de cena por substituição,
          preservando o histórico.
        </p>
      </CardContent>
    </Card>
  )
}
