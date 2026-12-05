/* T-F4-005 (SPEC-4-003) — ENCAMINHAMENTO PARA AS ÁREAS.
   Onde vive: dentro do pedido, logo abaixo do investimento e da proposta — é onde o gestor está
   quando decide encaminhar.

   A REGRA DO CHAMPION (04/12/2026): "segue com o encaminhamento de todas as áreas descritas no
   documento" — Vendas, Financeiro, Regulatório, P&D/Laboratório, Área Técnica, PCP, Produção,
   Envase, Compras/Estoque, Logística.

   T-F4-006 (05/12/2026): o atraso, a escalada, a expiração e a reabertura. O ATRASO É CALCULADO NO
   SERVIDOR (`/handoff-pedido` e `/handoff-atrasos`); esta tela só mostra o que ele respondeu —
   dois lugares calculando dariam dois números. Respostas do champion: escala para gestor + dono
   da área, 1 dia depois do prazo; expira 3 dias depois; reabre gestor/admin e o dono da área.

   LIÇÕES APLICADAS AQUI:
     • Ação em bloco próprio, com título e legenda de uma linha dizendo o que cada botão faz.
     • Botão que a pessoa não pode usar aparece DESABILITADO com o motivo, nunca sumindo.
     • Lista que cresce tem altura máxima e rolagem própria, para não empurrar as ações.
     • Falha de leitura APARECE com "Tentar de novo" — nunca vira "nenhum registro".
     • Área sem responsável não finge que foi encaminhada: mostra PENDÊNCIA NOMEADA. */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Siren,
  UserRound,
  XCircle,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface HandoffAtivo {
  record_id: string
  handoff_id: string
  estado: string
  responsavel: string
  prazo_em: string
  pacote: string
  enviado_por: string
  enviado_em: string
  aceito_por: string
  motivo_recusa: string
  devolvido_a: string
  rodada: number
  // T-F4-006 — o atraso vem CALCULADO do servidor; a tela só mostra
  expira_em: string
  atrasado: boolean
  dias_atraso: number
  escalonamento_devido: boolean
  escalado_em: string
  escalado_para: string
  expirado_em: string
  reaberto_em: string
  pode_escalar: boolean
  pode_reabrir: boolean
}

interface AreaLinha {
  area_record: string
  codigo: string
  nome: string
  ordem: number
  pacote_padrao: string
  responsavel_padrao: string
  prazo_padrao_dias: number
  ve_valor: boolean
  pode_ver: boolean
  tem_responsavel: boolean
  handoff: HandoffAtivo | null
  historico_total: number
}

interface PedidoInfo {
  record_id: string
  pedido_id: string
  cliente: string
  projeto: string
  estado: string
  prazo: string
  data_alvo: string
}

interface ConfigAtraso {
  prazo_padrao_dias: number
  escalar_apos_dias: number
  expirar_apos_dias: number
  escalar_para: string
  quem_reabre: string
}

interface Dados {
  pedido: PedidoInfo
  produtos: { produto: string; tamanho: string; objetivo_custo: string; quantidade: string }[]
  amostras: { aprovadas: number; recusadas: number; ultima: string }
  areas: AreaLinha[]
  pode: { enviar: boolean; decidir: boolean }
  config_atraso?: ConfigAtraso
  eu_sou: { papel: string; areas: string[] }
}

const ESTADO_TEXTO: Record<string, string> = {
  enviado: 'Aguardando a área',
  aceito: 'Aceito pela área',
  recusado: 'Recusado',
  concluido: 'Concluído',
  expirado: 'Expirou sem resposta',
}

function dataBR(iso: string) {
  if (!iso) return ''
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toLocaleDateString('pt-BR')
}

interface Props {
  pedidoId: string
}

export default function HandoffAreas({ pedidoId }: Props) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  // envio
  const [aberto, setAberto] = useState(false)
  const [selecionadas, setSelecionadas] = useState<Record<string, boolean>>({})
  const [pacotes, setPacotes] = useState<Record<string, string>>({})
  const [responsaveis, setResponsaveis] = useState<Record<string, string>>({})
  const [prazos, setPrazos] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)
  const [erroEnvio, setErroEnvio] = useState('')

  // decisão da área
  const [decidindo, setDecidindo] = useState('')
  const [motivoRecusa, setMotivoRecusa] = useState('')
  const [erroDecisao, setErroDecisao] = useState('')

  // T-F4-006 — escalar e reabrir, com motivo
  const [acaoAberta, setAcaoAberta] = useState('')
  const [acaoTipo, setAcaoTipo] = useState<'escalar' | 'reabrir'>('escalar')
  const [motivoAcao, setMotivoAcao] = useState('')
  const [erroAcao, setErroAcao] = useState('')

  async function escalarOuReabrir(recordId: string) {
    setErroAcao('')
    if (motivoAcao.trim().length < 10) {
      setErroAcao('Escreva o motivo com pelo menos 10 caracteres.')
      return
    }
    setSalvando(true)
    try {
      const r = await pb.send<{ mensagem: string }>(
        acaoTipo === 'escalar' ? '/handoff/escalar' : '/handoff/reabrir',
        { method: 'POST', body: { handoff: recordId, motivo: motivoAcao.trim() } },
      )
      setAcaoAberta('')
      setMotivoAcao('')
      await carregar()
      toast({ title: acaoTipo === 'escalar' ? 'Escalado' : 'Reaberto', description: r.mensagem })
    } catch (e) {
      setErroAcao((e as { message?: string })?.message || 'A ação não foi registrada.')
    } finally {
      setSalvando(false)
    }
  }

  // documento que a área recebeu (a proposta, com ou sem valor conforme a área)
  const [docAberto, setDocAberto] = useState('')
  const [docTexto, setDocTexto] = useState<Record<string, string>>({})
  const [docVersao, setDocVersao] = useState<Record<string, string>>({})
  const [docAviso, setDocAviso] = useState<Record<string, string>>({})
  const [docErro, setDocErro] = useState<Record<string, string>>({})
  const [docCarregando, setDocCarregando] = useState('')

  async function abrirDocumento(handoffRecord: string, pedirComValor = false) {
    // o botão "Ver com valores" troca a versão do MESMO documento; só o botão principal fecha
    if (docAberto === handoffRecord && !pedirComValor) {
      setDocAberto('')
      return
    }
    setDocAberto(handoffRecord)
    setDocCarregando(handoffRecord)
    setDocErro((m) => ({ ...m, [handoffRecord]: '' }))
    try {
      const q = pedirComValor ? '&versao=com_valor' : ''
      const r = await pb.send<{
        documento: string
        versao_entregue: string
        aviso: string
        tem_documento: boolean
        proposta_id: string
      }>(`/handoff-documento?handoff=${encodeURIComponent(handoffRecord)}${q}`, {
        method: 'GET',
      })
      setDocTexto((m) => ({ ...m, [handoffRecord]: r.documento || '' }))
      setDocVersao((m) => ({ ...m, [handoffRecord]: r.versao_entregue || '' }))
      setDocAviso((m) => ({ ...m, [handoffRecord]: r.aviso || '' }))
      if (!r.tem_documento) {
        setDocErro((m) => ({
          ...m,
          [handoffRecord]:
            'Este encaminhamento ainda não tem documento: a proposta não estava pronta quando ele foi enviado.',
        }))
      }
    } catch (e) {
      const msg = (e as { message?: string })?.message || 'Não consegui ler o documento.'
      setDocErro((m) => ({ ...m, [handoffRecord]: msg }))
    } finally {
      setDocCarregando('')
    }
  }

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const r = await pb.send<Dados>(`/handoff-pedido?pedido=${encodeURIComponent(pedidoId)}`, {
        method: 'GET',
      })
      setDados(r)
    } catch (e) {
      setErro(
        (e as { message?: string })?.message ||
          'Não foi possível ler o encaminhamento deste pedido.',
      )
    } finally {
      setCarregando(false)
    }
  }, [pedidoId])

  useEffect(() => {
    carregar()
  }, [carregar])

  function abrirEnvio() {
    if (!dados) return
    // pré-marca as áreas que já têm responsável e ainda não foram encaminhadas
    const sel: Record<string, boolean> = {}
    const pac: Record<string, string> = {}
    const resp: Record<string, string> = {}
    const prz: Record<string, string> = {}
    for (const a of dados.areas) {
      sel[a.codigo] = a.tem_responsavel && !a.handoff
      pac[a.codigo] = a.handoff?.pacote || a.pacote_padrao
      resp[a.codigo] = a.handoff?.responsavel || a.responsavel_padrao
      prz[a.codigo] = String(a.prazo_padrao_dias || '')
    }
    setSelecionadas(sel)
    setPacotes(pac)
    setResponsaveis(resp)
    setPrazos(prz)
    setErroEnvio('')
    setAberto(true)
  }

  async function enviar() {
    if (!dados) return
    setErroEnvio('')
    const areas = Object.keys(selecionadas).filter((k) => selecionadas[k])
    if (areas.length === 0) {
      setErroEnvio('Marque pelo menos uma área.')
      return
    }
    // área marcada sem responsável: o servidor recusa com pendência nomeada — avisamos antes
    const semDono = areas.filter((c) => !(responsaveis[c] || '').trim())
    if (semDono.length > 0) {
      const nomes = semDono
        .map((c) => dados.areas.find((a) => a.codigo === c)?.nome || c)
        .join(', ')
      setErroEnvio(
        `Falta o responsável de: ${nomes}. O encaminhamento precisa de um dono — sem ele, a área fica como pendência nomeada.`,
      )
      return
    }
    setSalvando(true)
    try {
      const r = await pb.send<{
        ok: boolean
        enviados: { area: string; nome: string; handoff_id: string }[]
        recusados: { area: string; motivo: string }[]
        mensagem: string
      }>('/handoff/enviar', {
        method: 'POST',
        body: { pedido: dados.pedido.pedido_id, areas, pacotes, prazos, responsaveis },
      })
      setAberto(false)
      await carregar()
      toast({
        title: r.ok ? 'Encaminhado' : 'Nada foi encaminhado',
        description: r.mensagem,
        variant: r.ok ? undefined : 'destructive',
      })
    } catch (e) {
      setErroEnvio((e as { message?: string })?.message || 'O encaminhamento não foi registrado.')
    } finally {
      setSalvando(false)
    }
  }

  async function decidir(handoffRecord: string, acao: 'aceitar' | 'recusar' | 'concluir') {
    setErroDecisao('')
    if (acao === 'recusar' && motivoRecusa.trim().length < 10) {
      setErroDecisao('Para recusar, escreva o motivo com pelo menos 10 caracteres.')
      return
    }
    setSalvando(true)
    try {
      const r = await pb.send<{ mensagem: string }>('/handoff/decidir', {
        method: 'POST',
        body: { handoff: handoffRecord, acao, motivo: motivoRecusa.trim() },
      })
      setDecidindo('')
      setMotivoRecusa('')
      await carregar()
      toast({ title: 'Registrado', description: r.mensagem })
    } catch (e) {
      setErroDecisao((e as { message?: string })?.message || 'A decisão não foi registrada.')
    } finally {
      setSalvando(false)
    }
  }

  if (carregando && !dados) {
    return <p className="text-xs text-muted-foreground">Carregando o encaminhamento...</p>
  }
  if (erro) {
    return (
      <div className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
        <strong>Não consegui ler o encaminhamento deste pedido.</strong> {erro}
        <button type="button" className="ml-1 underline" onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    )
  }
  if (!dados) return null

  const podeEnviar = dados.pode.enviar
  const ehGestorOuAdmin = dados.pode.enviar || dados.eu_sou.papel === 'gestor'
  const jaEnviados = dados.areas.filter((a) => a.handoff).length
  const semDonoTotal = dados.areas.filter((a) => !a.tem_responsavel).length

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4" />
            Encaminhamento para as áreas
          </CardTitle>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-[11px]"
            onClick={carregar}
            disabled={carregando}
          >
            <RefreshCw className={`mr-1 h-3 w-3 ${carregando ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {jaEnviados > 0
            ? `${jaEnviados} de ${dados.areas.length} áreas receberam este pedido.`
            : 'Nenhuma área recebeu este pedido ainda.'}
          {dados.config_atraso
            ? ` Cada área recebe prazo de ${dados.config_atraso.prazo_padrao_dias} dias; a escalada é ${dados.config_atraso.escalar_apos_dias} dia(s) depois do prazo e a expiração, ${dados.config_atraso.expirar_apos_dias} dia(s) depois.`
            : ''}
        </p>
      </CardHeader>
      <CardContent className="space-y-2">
        {/* ---------- AÇÕES ---------- */}
        <div className="rounded border border-sky-300 bg-sky-50 p-2">
          <p className="text-xs font-semibold text-sky-900">Ações do encaminhamento</p>
          <p className="mb-1 text-[11px] text-muted-foreground">
            Encaminhar monta o pacote de cada área a partir deste pedido. A área aceita ou recusa
            com motivo; o atraso aparece sozinho e a escalada é registrada.
          </p>
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={abrirEnvio}
            disabled={salvando || !podeEnviar}
            title={
              podeEnviar
                ? undefined
                : 'Encaminhar é do gestor comercial (ou admin). O vendedor pede ao gestor.'
            }
          >
            <Send className="mr-1 h-3 w-3" />
            Encaminhar para as áreas
          </Button>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Nada avança sem o aceite da área. Recusa volta para quem encaminhou, com o motivo.
          </p>
        </div>

        {/* ---- formulário de envio ---- */}
        {aberto && (
          <div className="max-h-[28rem] overflow-y-auto rounded border border-sky-300 bg-white p-2">
            <p className="text-xs font-medium">Escolha as áreas e confira o pacote de cada uma</p>
            <p className="text-[11px] text-muted-foreground">
              O pacote vem do documento do processo. Você pode ajustar o texto antes de enviar.
            </p>

            <div className="mt-1 space-y-1">
              {dados.areas.map((a) => (
                <div key={a.codigo} className="rounded border p-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5"
                      checked={!!selecionadas[a.codigo]}
                      onChange={(e) =>
                        setSelecionadas((s) => ({ ...s, [a.codigo]: e.target.checked }))
                      }
                      disabled={!!a.handoff}
                    />
                    <span className="text-xs font-medium">{a.nome}</span>
                    {a.handoff ? (
                      <span className="text-[11px] text-muted-foreground">
                        já encaminhada ({a.handoff.handoff_id})
                      </span>
                    ) : !a.tem_responsavel && !(responsaveis[a.codigo] || '').trim() ? (
                      <span className="flex items-center gap-1 text-[11px] text-amber-800">
                        <AlertTriangle className="h-3 w-3" />
                        sem responsável — pendência nomeada
                      </span>
                    ) : null}
                  </div>

                  {sel(a.codigo) && (
                    <div className="mt-1 grid gap-1">
                      <div className="grid gap-1 sm:grid-cols-[1fr_5rem]">
                        <div>
                          <Label className="text-[11px]">Responsável pela área</Label>
                          <Input
                            value={responsaveis[a.codigo] || ''}
                            onChange={(e) =>
                              setResponsaveis((r) => ({ ...r, [a.codigo]: e.target.value }))
                            }
                            placeholder="Nome de quem recebe"
                            className="h-7 text-xs"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">Prazo (dias)</Label>
                          <Input
                            type="number"
                            value={prazos[a.codigo] || ''}
                            onChange={(e) =>
                              setPrazos((p) => ({ ...p, [a.codigo]: e.target.value }))
                            }
                            placeholder="0"
                            className="h-7 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <Label className="text-[11px]">O que esta área recebe</Label>
                        <Textarea
                          rows={3}
                          value={pacotes[a.codigo] || ''}
                          onChange={(e) =>
                            setPacotes((p) => ({ ...p, [a.codigo]: e.target.value }))
                          }
                          className="text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {erroEnvio && (
              <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">{erroEnvio}</p>
            )}

            <div className="mt-1 flex gap-1">
              <Button size="sm" className="h-7 text-xs" onClick={enviar} disabled={salvando}>
                {salvando ? 'Enviando...' : 'Encaminhar selecionadas'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setAberto(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {/* ---------- AS ÁREAS ---------- */}
        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {dados.areas.map((a) => {
            const h = a.handoff
            return (
              <div key={a.codigo} className="rounded border bg-white p-1.5 text-[11px]">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="text-xs font-medium">{a.nome}</span>
                  {h ? (
                    <span
                      className={
                        h.estado === 'aceito' || h.estado === 'concluido'
                          ? 'font-medium text-emerald-800'
                          : h.estado === 'recusado' || h.estado === 'expirado'
                            ? 'font-medium text-rose-800'
                            : 'font-medium text-amber-800'
                      }
                    >
                      {ESTADO_TEXTO[h.estado] || h.estado}
                      {h.prazo_em ? ` · prazo ${dataBR(h.prazo_em)}` : ''}
                      {h.atrasado && h.dias_atraso > 0
                        ? ` · ${h.dias_atraso === 1 ? '1 dia de atraso' : `${h.dias_atraso} dias de atraso`}`
                        : ''}
                    </span>
                  ) : a.tem_responsavel ? (
                    <span className="text-muted-foreground">ainda não encaminhada</span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-800">
                      <AlertTriangle className="h-3 w-3" />
                      pendência: falta o responsável
                    </span>
                  )}
                </div>

                {h && (
                  <>
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <UserRound className="h-3 w-3" />
                      {h.responsavel || '—'} · enviado por {h.enviado_por || '—'} em{' '}
                      {dataBR(h.enviado_em)}
                      {h.prazo_em ? ` · prazo ${dataBR(h.prazo_em)}` : ''}
                    </p>

                    {/* T-F4-006 — O ATRASO APARECE AQUI, no cartão da área.
                        O cálculo é do servidor; esta linha só diz o que ele respondeu. */}
                    {h.escalonamento_devido && !h.escalado_em && (
                      <p className="mt-1 flex items-start gap-1 rounded bg-rose-100 p-1 text-rose-900">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>
                          Passou do prazo e não respondeu — está para escalar. Vai para{' '}
                          {dados?.config_atraso?.escalar_para === 'dono'
                            ? 'o dono da área'
                            : dados?.config_atraso?.escalar_para === 'gestor'
                              ? 'o gestor comercial'
                              : 'o gestor comercial e o dono da área'}
                          .
                        </span>
                      </p>
                    )}
                    {h.escalado_em && (
                      <p className="mt-1 text-rose-900">
                        Escalado em {dataBR(h.escalado_em)} para {h.escalado_para || '—'}
                      </p>
                    )}
                    {h.estado === 'expirado' && (
                      <p className="mt-1 flex items-center gap-1 text-rose-900">
                        <XCircle className="h-3 w-3" />
                        Expirou em {dataBR(h.expirado_em)} sem resposta da área.
                      </p>
                    )}
                    {h.reaberto_em && (
                      <p className="text-slate-700">Reaberto em {dataBR(h.reaberto_em)}</p>
                    )}
                    {h.pacote && (
                      <p className="mt-0.5 whitespace-pre-line text-neutral-700">{h.pacote}</p>
                    )}
                    {h.estado === 'recusado' && h.motivo_recusa && (
                      <p className="mt-0.5 rounded bg-rose-50 p-1 text-rose-900">
                        Motivo da recusa: {h.motivo_recusa} · voltou para {h.devolvido_a || '—'}
                      </p>
                    )}
                    {h.aceito_por && <p className="text-emerald-800">Aceito por {h.aceito_por}</p>}

                    {/* O QUE A ÁREA RECEBEU — a proposta, com ou sem valores conforme a área.
                        O valor não está escondido aqui: ele mora numa versão que esta área não
                        consegue ler, e o servidor devolve erro se ela pedir. */}
                    <div className="mt-1 rounded border border-slate-300 bg-slate-50 p-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-800">
                          O que esta área recebeu
                        </span>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 bg-white text-[11px]"
                            onClick={() => abrirDocumento(h.record_id)}
                            disabled={docCarregando === h.record_id}
                          >
                            {docCarregando === h.record_id ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <FileText className="mr-1 h-3 w-3" />
                            )}
                            {docAberto === h.record_id ? 'Fechar o documento' : 'Ver o documento'}
                          </Button>
                          {ehGestorOuAdmin && !a.ve_valor && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 bg-white text-[11px]"
                              onClick={() => abrirDocumento(h.record_id, true)}
                              disabled={docCarregando === h.record_id}
                              title="Conferência do gestor: a versão com os valores"
                            >
                              Ver com valores
                            </Button>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        A orientação desta área e a proposta do pedido.{' '}
                        {a.ve_valor
                          ? 'Esta área vê os valores.'
                          : 'Esta área recebe a proposta sem os valores.'}
                      </p>
                      {docAberto === h.record_id && (
                        <div className="mt-1">
                          {docErro[h.record_id] && (
                            <p className="rounded border border-rose-200 bg-rose-50 p-1 text-[11px] text-rose-900">
                              {docErro[h.record_id]}
                            </p>
                          )}
                          {docAviso[h.record_id] && (
                            <p className="mb-1 rounded border border-amber-200 bg-amber-50 p-1 text-[11px] text-amber-900">
                              {docAviso[h.record_id]}
                            </p>
                          )}
                          {docVersao[h.record_id] && !docErro[h.record_id] && (
                            <p className="mb-1 text-[11px] font-medium text-slate-700">
                              Versão entregue:{' '}
                              {docVersao[h.record_id] === 'com_valor'
                                ? 'com valores'
                                : 'sem valores'}
                            </p>
                          )}
                          {docTexto[h.record_id] ? (
                            <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded border bg-white p-2 font-sans text-[11px] leading-relaxed text-neutral-800">
                              {docTexto[h.record_id]}
                            </pre>
                          ) : null}
                        </div>
                      )}
                    </div>

                    {/* ações da área — só para quem é da área ou gestor/admin */}
                    {a.pode_ver && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {h.estado === 'enviado' && (
                          <>
                            <Button
                              size="sm"
                              className="h-6 text-[11px]"
                              onClick={() => decidir(h.record_id, 'aceitar')}
                              disabled={salvando}
                            >
                              <CheckCircle2 className="mr-1 h-3 w-3" />
                              Aceitar
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 text-[11px]"
                              onClick={() => {
                                setDecidindo(h.record_id)
                                setMotivoRecusa('')
                                setErroDecisao('')
                              }}
                              disabled={salvando}
                            >
                              <XCircle className="mr-1 h-3 w-3" />
                              Recusar
                            </Button>
                          </>
                        )}
                        {h.estado === 'aceito' && (
                          <Button
                            size="sm"
                            className="h-6 text-[11px]"
                            onClick={() => decidir(h.record_id, 'concluir')}
                            disabled={salvando}
                          >
                            <BadgeCheck className="mr-1 h-3 w-3" />
                            Concluir
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 text-[11px]"
                          onClick={() => {
                            setAcaoTipo('escalar')
                            setAcaoAberta(h.record_id)
                            setMotivoAcao('')
                            setErroAcao('')
                          }}
                          disabled={!h.pode_escalar || salvando}
                          title={
                            h.pode_escalar
                              ? 'Registra para quem o encaminhamento foi elevado'
                              : h.escalado_em
                                ? 'Este encaminhamento já foi escalado'
                                : 'Escalar aparece quando o prazo passa e a área não responde'
                          }
                        >
                          <Siren className="mr-1 h-3 w-3" />
                          Escalar
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 text-[11px]"
                          onClick={() => {
                            setAcaoTipo('reabrir')
                            setAcaoAberta(h.record_id)
                            setMotivoAcao('')
                            setErroAcao('')
                          }}
                          disabled={!h.pode_reabrir || salvando}
                          title={
                            h.pode_reabrir
                              ? 'Volta o encaminhamento ao trabalho, com registro'
                              : 'Reabrir vale para recusado, concluído ou expirado — e é do gestor/admin e do dono da área'
                          }
                        >
                          <RotateCcw className="mr-1 h-3 w-3" />
                          Reabrir
                        </Button>
                      </div>
                    )}

                    {acaoAberta === h.record_id && (
                      <div className="mt-1 rounded border border-slate-300 bg-white p-1">
                        <Label className="text-[11px]">
                          {acaoTipo === 'escalar'
                            ? 'Por que está escalando? (obrigatório)'
                            : 'Por que está reabrindo? (obrigatório)'}
                        </Label>
                        <Textarea
                          rows={2}
                          value={motivoAcao}
                          onChange={(e) => setMotivoAcao(e.target.value)}
                          className="text-xs"
                          placeholder={
                            acaoTipo === 'escalar'
                              ? 'Ex.: a área não respondeu e o cliente cobra o prazo'
                              : 'Ex.: a área recebeu o material que faltava'
                          }
                        />
                        {erroAcao && <p className="text-[11px] text-rose-900">{erroAcao}</p>}
                        <div className="mt-0.5 flex gap-1">
                          <Button
                            size="sm"
                            className="h-6 text-[11px]"
                            onClick={() => escalarOuReabrir(h.record_id)}
                            disabled={salvando}
                          >
                            {acaoTipo === 'escalar' ? 'Confirmar escalada' : 'Confirmar reabertura'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-[11px]"
                            onClick={() => setAcaoAberta('')}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    )}

                    {decidindo === h.record_id && (
                      <div className="mt-1 rounded border border-rose-300 bg-rose-50 p-1">
                        <Label className="text-[11px] text-rose-900">
                          Por que a área está recusando? (obrigatório)
                        </Label>
                        <Textarea
                          rows={2}
                          value={motivoRecusa}
                          onChange={(e) => setMotivoRecusa(e.target.value)}
                          placeholder="Ex.: falta o país de destino para avaliar o registro"
                          className="text-xs"
                        />
                        {erroDecisao && (
                          <p className="mt-0.5 text-[11px] text-rose-900">{erroDecisao}</p>
                        )}
                        <div className="mt-0.5 flex gap-1">
                          <Button
                            size="sm"
                            className="h-6 text-[11px]"
                            onClick={() => decidir(h.record_id, 'recusar')}
                            disabled={salvando}
                          >
                            Confirmar recusa
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-[11px]"
                            onClick={() => setDecidindo('')}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>

        {semDonoTotal > 0 && (
          <p className="flex items-start gap-1 text-[11px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            {semDonoTotal} {semDonoTotal === 1 ? 'área ainda não tem' : 'áreas ainda não têm'}{' '}
            responsável definido. Sem dono, o sistema não encaminha: mostra a pendência em vez de
            fingir que a área recebeu.
          </p>
        )}

        <p className="text-[11px] text-muted-foreground">
          O encaminhamento não envia mensagem ao cliente nem altera preço. Cada área vê só o que é
          dela; o atraso, a escalada e a expiração são calculados aqui no servidor.
        </p>
      </CardContent>
    </Card>
  )

  function sel(codigo: string) {
    return !!selecionadas[codigo]
  }
}
