/* T-F4-006 (SPEC-4-003, onda 6) — ACOMPANHAMENTO DOS ENCAMINHAMENTOS.
   O que esta tela é: a lista dos encaminhamentos às áreas com o ATRASO calculado no servidor, o
   que já escalou, o que expirou e o que pode ser reaberto.

   AS RESPOSTAS DO CHAMPION (05/12/2026), que valem aqui:
     • escala para GESTOR + DONO DA ÁREA;
     • escala 1 dia depois do prazo;
     • expira 3 dias depois do prazo, sem resposta;
     • prazo único de 5 dias nas 10 áreas (configurável, com motivo e Trilha);
     • reabre gestor/admin e o dono da área.

   O QUE ELA NÃO É: não manda e-mail nem WhatsApp. O alerta é esta tela e o contador no menu — a
   mesma decisão do lembrete do follow-up (T-F4-002). Escalar é REGISTRAR para quem, não enviar.

   LIÇÕES APLICADAS: ação em bloco próprio com legenda; botão que a pessoa não pode usar aparece
   DESABILITADO com o motivo; lista que cresce tem altura máxima e rolagem; falha de leitura
   APARECE com "Tentar de novo" (nunca vira "nenhum encaminhamento"). */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Clock,
  History,
  RefreshCw,
  RotateCcw,
  Settings2,
  Siren,
  Timer,
  XCircle,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'

interface Item {
  record_id: string
  handoff_id: string
  pedido_id: string
  cliente_nome: string
  area: string
  area_nome: string
  estado: string
  responsavel: string
  prazo_em: string
  expira_em: string
  dias_atraso: number
  atrasado: boolean
  escalonamento_devido: boolean
  escalado_em: string
  escalado_para: string
  expirado_em: string
  reaberto_em: string
  motivo_recusa: string
  rodada: number
  pode_escalar: boolean
  pode_reabrir: boolean
}

interface Config {
  prazo_padrao_dias: number
  escalar_apos_dias: number
  expirar_apos_dias: number
  escalar_para: string
  quem_reabre: string
  atualizado_por: string
  atualizado_em: string
  motivo: string
}

interface Resposta {
  config: Config
  visao: string
  total: number
  pendentes: number
  atrasados: number
  escalar: number
  expirados_agora: number
  itens: Item[]
}

interface Evento {
  id: string
  created: string
  acao: string
  campo: string
  antes: string
  depois: string
  motivo: string
  ator_nome: string
  ator_papel: string
  resultado: string
}

const ESTADO_TEXTO: Record<string, string> = {
  enviado: 'Aguardando a área',
  aceito: 'Aceito pela área',
  recusado: 'Recusado',
  concluido: 'Concluído',
  expirado: 'Expirou sem resposta',
}

const ROTULO_ACAO: Record<string, string> = {
  enviar_handoff: 'Encaminhou',
  aceitar_handoff: 'Aceitou',
  recusar_handoff: 'Recusou',
  concluir_handoff: 'Concluiu',
  expirar_handoff: 'Expirou (sem resposta)',
  escalar_handoff: 'Escalou',
  reabrir_handoff: 'Reabriu',
  configurar_handoff: 'Mudou o prazo padrão',
  ler_documento_handoff: 'Tentou ler o documento',
}

function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toLocaleDateString('pt-BR')
}

function dataHoraBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function atrasoTexto(i: Item) {
  if (i.estado === 'expirado') return 'expirou sem resposta'
  if (!i.atrasado) return ''
  if (i.dias_atraso === 1) return '1 dia de atraso'
  return `${i.dias_atraso} dias de atraso`
}

interface Props {
  onVoltar: () => void
}

export default function EncaminhamentosPainel({ onVoltar }: Props) {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [soAtrasados, setSoAtrasados] = useState(false)

  // configurar
  const [editando, setEditando] = useState(false)
  const [prazo, setPrazo] = useState('5')
  const [escalarEm, setEscalarEm] = useState('1')
  const [expirarEm, setExpirarEm] = useState('3')
  const [escalarPara, setEscalarPara] = useState('gestor_dono')
  const [quemReabre, setQuemReabre] = useState('gestor_area')
  const [motivoCfg, setMotivoCfg] = useState('')
  const [erroCfg, setErroCfg] = useState('')
  const [salvandoCfg, setSalvandoCfg] = useState(false)

  // escalar / reabrir / histórico
  const [acaoAberta, setAcaoAberta] = useState('')
  const [acaoTipo, setAcaoTipo] = useState<'escalar' | 'reabrir'>('escalar')
  const [motivoAcao, setMotivoAcao] = useState('')
  const [erroAcao, setErroAcao] = useState('')
  const [salvandoAcao, setSalvandoAcao] = useState(false)
  const [historicoDe, setHistoricoDe] = useState('')
  const [historico, setHistorico] = useState<Evento[]>([])
  const [negados, setNegados] = useState<Evento[]>([])
  const [erroHist, setErroHist] = useState('')
  const [carregandoHist, setCarregandoHist] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const q = soAtrasados ? '?atrasados=1' : ''
      const r = await pb.send<Resposta>(`/handoff-atrasos${q}`, { method: 'GET' })
      setDados(r)
      setPrazo(String(r.config?.prazo_padrao_dias ?? 5))
      setEscalarEm(String(r.config?.escalar_apos_dias ?? 1))
      setExpirarEm(String(r.config?.expirar_apos_dias ?? 3))
      setEscalarPara(r.config?.escalar_para || 'gestor_dono')
      setQuemReabre(r.config?.quem_reabre || 'gestor_area')
    } catch (e) {
      setErro(
        (e as { message?: string })?.message ||
          'Não foi possível ler os encaminhamentos das áreas.',
      )
    } finally {
      setCarregando(false)
    }
  }, [soAtrasados])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function salvarConfig() {
    setErroCfg('')
    if (motivoCfg.trim().length < 10) {
      setErroCfg('Escreva o motivo com pelo menos 10 caracteres — ele fica na Trilha.')
      return
    }
    setSalvandoCfg(true)
    try {
      const r = await pb.send<{ mensagem: string }>('/handoff/configurar', {
        method: 'POST',
        body: {
          prazo_padrao_dias: Number(prazo),
          escalar_apos_dias: Number(escalarEm),
          expirar_apos_dias: Number(expirarEm),
          escalar_para: escalarPara,
          quem_reabre: quemReabre,
          motivo: motivoCfg.trim(),
        },
      })
      setEditando(false)
      setMotivoCfg('')
      await carregar()
      toast({ title: 'Prazo registrado', description: r.mensagem })
    } catch (e) {
      setErroCfg((e as { message?: string })?.message || 'A configuração não foi salva.')
    } finally {
      setSalvandoCfg(false)
    }
  }

  function abrirAcao(item: Item, tipo: 'escalar' | 'reabrir') {
    setAcaoAberta(item.record_id)
    setAcaoTipo(tipo)
    setMotivoAcao('')
    setErroAcao('')
  }

  async function confirmarAcao(item: Item) {
    setErroAcao('')
    if (motivoAcao.trim().length < 10) {
      setErroAcao('Escreva o motivo com pelo menos 10 caracteres.')
      return
    }
    setSalvandoAcao(true)
    try {
      const rota = acaoTipo === 'escalar' ? '/handoff/escalar' : '/handoff/reabrir'
      const r = await pb.send<{ mensagem: string }>(rota, {
        method: 'POST',
        body: { handoff: item.record_id, motivo: motivoAcao.trim() },
      })
      setAcaoAberta('')
      await carregar()
      toast({ title: acaoTipo === 'escalar' ? 'Escalado' : 'Reaberto', description: r.mensagem })
    } catch (e) {
      setErroAcao((e as { message?: string })?.message || 'A ação não foi registrada.')
    } finally {
      setSalvandoAcao(false)
    }
  }

  async function verHistorico(item: Item) {
    if (historicoDe === item.record_id) {
      setHistoricoDe('')
      setHistorico([])
      setNegados([])
      setErroHist('')
      return
    }
    setHistoricoDe(item.record_id)
    setHistorico([])
    setNegados([])
    setErroHist('')
    setCarregandoHist(true)
    try {
      const r = await pb.send<{ itens: Evento[]; negados: Evento[] }>(
        `/handoff-historico?handoff=${encodeURIComponent(item.record_id)}`,
        { method: 'GET' },
      )
      setHistorico(r.itens || [])
      setNegados(r.negados || [])
    } catch (e) {
      setErroHist(
        (e as { message?: string })?.message ||
          'Não foi possível ler o histórico deste encaminhamento.',
      )
    } finally {
      setCarregandoHist(false)
    }
  }

  const veTudo = podeVerTudo()

  if (carregando && !dados) {
    return (
      <div className="container mx-auto max-w-5xl p-6">
        <p className="text-muted-foreground">Carregando os encaminhamentos...</p>
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      {/* ---------- CABEÇALHO ---------- */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Encaminhamentos para as áreas</h1>
          <p className="text-sm text-muted-foreground">
            O que cada área recebeu, quanto está parado e o que passou do prazo. O sistema alerta e
            registra; quem cobra é você.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={carregar} disabled={carregando}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            Atualizar
          </Button>
          <Button variant="outline" onClick={onVoltar}>
            <ArrowLeft className="mr-1 h-4 w-4" />
            Voltar
          </Button>
        </div>
      </div>

      {erro && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          <strong>Não consegui ler os encaminhamentos.</strong> {erro}
          <button type="button" className="ml-1 underline" onClick={carregar}>
            Tentar de novo
          </button>
        </div>
      )}

      {/* ---------- AVISO DE ATRASO (só na tela) ---------- */}
      {((dados?.escalar ?? 0) > 0 || (dados?.expirados_agora ?? 0) > 0) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <Siren className="mt-0.5 h-4 w-4 text-amber-700" />
          <div className="text-sm text-amber-950">
            <p className="font-medium">Precisa de decisão sua</p>
            <p>
              {(dados?.escalar ?? 0) > 0 && (
                <>
                  <strong>{dados?.escalar}</strong>{' '}
                  {(dados?.escalar ?? 0) === 1
                    ? 'encaminhamento passou do prazo e está para escalar'
                    : 'encaminhamentos passaram do prazo e estão para escalar'}
                  {(dados?.expirados_agora ?? 0) > 0 ? ' e ' : '.'}{' '}
                </>
              )}
              {(dados?.expirados_agora ?? 0) > 0 && (
                <>
                  <strong>{dados?.expirados_agora}</strong>{' '}
                  {(dados?.expirados_agora ?? 0) === 1
                    ? 'expirou agora sem resposta da área.'
                    : 'expiraram agora sem resposta da área.'}
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* ---------- RESUMO ---------- */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Em andamento</p>
            <p className="text-2xl font-semibold">{dados?.pendentes ?? 0}</p>
            <p className="text-xs text-muted-foreground">
              {dados?.visao === 'todas' ? 'todas as áreas' : 'só a sua área'}
            </p>
          </CardContent>
        </Card>
        <Card className={(dados?.atrasados ?? 0) > 0 ? 'border-amber-300 bg-amber-50' : ''}>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Passaram do prazo</p>
            <p className="text-2xl font-semibold">{dados?.atrasados ?? 0}</p>
            <p className="text-xs text-muted-foreground">sem resposta além do combinado</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Prazo padrão por área</p>
            <p className="text-2xl font-semibold">{dados?.config?.prazo_padrao_dias ?? 5} dias</p>
            <p className="text-xs text-muted-foreground">
              escala {dados?.config?.escalar_apos_dias ?? 1}d depois · expira{' '}
              {dados?.config?.expirar_apos_dias ?? 3}d depois
            </p>
          </CardContent>
        </Card>
      </div>

      {/* ---------- AÇÕES ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Settings2 className="h-4 w-4" />
            Ações do acompanhamento
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            <strong>Mostrar só os atrasados</strong> filtra a lista para quem passou do prazo.{' '}
            <strong>Alterar o prazo padrão</strong> muda o prazo usado nos próximos encaminhamentos
            — o prazo já combinado de um encaminhamento não muda.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={soAtrasados ? 'default' : 'outline'}
              onClick={() => setSoAtrasados((v) => !v)}
            >
              <Timer className="mr-1 h-3.5 w-3.5" />
              {soAtrasados ? 'Mostrando só os atrasados' : 'Mostrar só os atrasados'}
            </Button>
            {veTudo && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditando((v) => !v)
                  setErroCfg('')
                }}
              >
                <Clock className="mr-1 h-3.5 w-3.5" />
                {editando ? 'Fechar alteração do prazo' : 'Alterar o prazo padrão'}
              </Button>
            )}
          </div>

          {editando && veTudo && (
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <Label htmlFor="h-prazo" className="text-xs">
                    Prazo por área (dias)
                  </Label>
                  <Input
                    id="h-prazo"
                    type="number"
                    min={1}
                    max={365}
                    value={prazo}
                    onChange={(e) => setPrazo(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="h-escala" className="text-xs">
                    Escala depois de (dias do prazo)
                  </Label>
                  <Input
                    id="h-escala"
                    type="number"
                    min={0}
                    max={60}
                    value={escalarEm}
                    onChange={(e) => setEscalarEm(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="h-expira" className="text-xs">
                    Expira depois de (dias do prazo)
                  </Label>
                  <Input
                    id="h-expira"
                    type="number"
                    min={1}
                    max={120}
                    value={expirarEm}
                    onChange={(e) => setExpirarEm(e.target.value)}
                  />
                </div>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Para quem escala</Label>
                  <select
                    className="h-9 w-full rounded-md border bg-white px-2 text-sm"
                    value={escalarPara}
                    onChange={(e) => setEscalarPara(e.target.value)}
                  >
                    <option value="gestor_dono">Gestor comercial e o dono da área</option>
                    <option value="gestor">Só o gestor comercial</option>
                    <option value="dono">Só o dono da área</option>
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Quem pode reabrir</Label>
                  <select
                    className="h-9 w-full rounded-md border bg-white px-2 text-sm"
                    value={quemReabre}
                    onChange={(e) => setQuemReabre(e.target.value)}
                  >
                    <option value="gestor_area">Gestor/admin e o dono da área</option>
                    <option value="gestor">Só gestor e admin</option>
                    <option value="area">Qualquer pessoa da área</option>
                  </select>
                </div>
              </div>
              <div className="mt-2">
                <Label htmlFor="h-motivo" className="text-xs">
                  Motivo da mudança (obrigatório)
                </Label>
                <Textarea
                  id="h-motivo"
                  rows={2}
                  placeholder="Ex.: o laboratório pediu mais tempo por causa da fila de testes"
                  value={motivoCfg}
                  onChange={(e) => setMotivoCfg(e.target.value)}
                />
              </div>
              {erroCfg && (
                <p className="mt-1 rounded bg-rose-50 p-1 text-xs text-rose-900">{erroCfg}</p>
              )}
              <div className="mt-2 flex items-center gap-2">
                <Button size="sm" onClick={salvarConfig} disabled={salvandoCfg}>
                  {salvandoCfg ? 'Salvando...' : 'Salvar prazo'}
                </Button>
                <span className="text-xs text-muted-foreground">
                  A troca registra o valor anterior e o novo na Trilha.
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- A LISTA ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4" />
            {dados?.total ?? 0} {(dados?.total ?? 0) === 1 ? 'encaminhamento' : 'encaminhamentos'}
            {soAtrasados ? ' (só atrasados)' : ''}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(dados?.itens.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">
              {soAtrasados
                ? 'Nenhum encaminhamento atrasado — todas as áreas estão dentro do prazo.'
                : 'Nenhum encaminhamento em andamento agora. O encaminhamento nasce no pedido, no bloco “Encaminhamento para as áreas”.'}
            </p>
          ) : (
            <div className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
              {(dados?.itens ?? []).map((i) => (
                <div
                  key={i.record_id}
                  className={`rounded border p-2 text-[12px] ${
                    i.escalonamento_devido
                      ? 'border-rose-300 bg-rose-50'
                      : i.atrasado || i.estado === 'expirado'
                        ? 'border-amber-300 bg-amber-50'
                        : 'bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-1">
                    <span className="text-xs font-semibold">
                      {i.area_nome}
                      <span className="ml-2 font-normal text-muted-foreground">
                        {i.handoff_id} · {i.cliente_nome || i.pedido_id}
                      </span>
                    </span>
                    <span
                      className={
                        i.estado === 'expirado' || i.escalonamento_devido
                          ? 'font-medium text-rose-800'
                          : i.estado === 'recusado'
                            ? 'font-medium text-rose-800'
                            : i.estado === 'concluido' || i.estado === 'aceito'
                              ? 'font-medium text-emerald-800'
                              : 'font-medium text-amber-800'
                      }
                    >
                      {ESTADO_TEXTO[i.estado] || i.estado}
                    </span>
                  </div>

                  <p className="text-muted-foreground">
                    {i.responsavel || 'sem responsável'} · prazo {dataBR(i.prazo_em)} · expira{' '}
                    {dataBR(i.expira_em)}
                    {atrasoTexto(i) ? ` · ${atrasoTexto(i)}` : ''}
                  </p>

                  {i.escalonamento_devido && !i.escalado_em && (
                    <p className="mt-1 flex items-center gap-1 rounded bg-rose-100 p-1 text-rose-900">
                      <AlertTriangle className="h-3 w-3" />
                      Passou do prazo há mais de {dados?.config?.escalar_apos_dias ?? 1} dia(s) sem
                      resposta — precisa escalar.{' '}
                      {dados?.config?.escalar_para === 'gestor_dono'
                        ? 'Vai para o gestor comercial e o dono da área.'
                        : dados?.config?.escalar_para === 'dono'
                          ? 'Vai para o dono da área.'
                          : 'Vai para o gestor comercial.'}
                    </p>
                  )}
                  {i.escalado_em && (
                    <p className="mt-1 text-rose-800">
                      Escalado em {dataHoraBR(i.escalado_em)} para {i.escalado_para || '—'}
                    </p>
                  )}
                  {i.estado === 'expirado' && (
                    <p className="mt-1 flex items-center gap-1 text-rose-900">
                      <XCircle className="h-3 w-3" />
                      Expirou em {dataBR(i.expirado_em)} sem resposta da área.
                    </p>
                  )}
                  {i.estado === 'recusado' && i.motivo_recusa && (
                    <p className="mt-1 rounded bg-white p-1 text-rose-900">
                      Motivo da recusa: {i.motivo_recusa}
                    </p>
                  )}
                  {i.reaberto_em && (
                    <p className="text-slate-700">Reaberto em {dataHoraBR(i.reaberto_em)}</p>
                  )}

                  <div className="mt-1 flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 bg-white text-[11px]"
                      onClick={() => abrirAcao(i, 'escalar')}
                      disabled={!i.pode_escalar || salvandoAcao}
                      title={
                        i.pode_escalar
                          ? undefined
                          : i.escalado_em
                            ? 'Este encaminhamento já foi escalado.'
                            : i.estado === 'recusado' || i.estado === 'concluido'
                              ? 'Encaminhamento encerrado — reabra antes de escalar.'
                              : 'Escalar é do gestor/admin ou do dono desta área.'
                      }
                    >
                      <Siren className="mr-1 h-3 w-3" />
                      Escalar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 bg-white text-[11px]"
                      onClick={() => abrirAcao(i, 'reabrir')}
                      disabled={!i.pode_reabrir || salvandoAcao}
                      title={
                        i.pode_reabrir
                          ? undefined
                          : 'Reabrir é do gestor/admin e do dono da área, e só depois de recusado, concluído ou expirado.'
                      }
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Reabrir
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 text-[11px]"
                      onClick={() => verHistorico(i)}
                      disabled={carregandoHist && historicoDe === i.record_id}
                    >
                      <History className="mr-1 h-3 w-3" />
                      {historicoDe === i.record_id ? 'Fechar histórico' : 'Histórico'}
                    </Button>
                  </div>

                  {acaoAberta === i.record_id && (
                    <div className="mt-1 rounded border border-slate-300 bg-white p-1.5">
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
                      <div className="mt-1 flex gap-1">
                        <Button
                          size="sm"
                          className="h-6 text-[11px]"
                          onClick={() => confirmarAcao(i)}
                          disabled={salvandoAcao}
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

                  {historicoDe === i.record_id && (
                    <div className="mt-1 rounded border border-slate-300 bg-white p-1.5">
                      <p className="text-[11px] font-semibold text-slate-800">
                        Histórico deste encaminhamento
                      </p>
                      {erroHist && (
                        <p className="rounded bg-rose-50 p-1 text-[11px] text-rose-900">
                          {erroHist}{' '}
                          <button
                            type="button"
                            className="underline"
                            onClick={() => verHistorico(i)}
                          >
                            Tentar de novo
                          </button>
                        </p>
                      )}
                      {historico.length === 0 && negados.length === 0 && !erroHist && (
                        <p className="text-[11px] text-muted-foreground">
                          Nenhum evento registrado para este encaminhamento ainda.
                        </p>
                      )}
                      {historico.length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {historico.map((ev) => (
                            <li key={ev.id} className="text-[11px] text-neutral-800">
                              <span className="text-muted-foreground">
                                {dataHoraBR(ev.created)}
                              </span>{' '}
                              <strong>{ROTULO_ACAO[ev.acao] || ev.acao}</strong>
                              {ev.antes || ev.depois ? (
                                <>
                                  {' '}
                                  ({ev.antes || '—'} → {ev.depois || '—'})
                                </>
                              ) : null}{' '}
                              — {ev.ator_nome || '—'}
                              {ev.motivo ? `: ${ev.motivo}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                      {negados.length > 0 && (
                        <div className="mt-1 rounded bg-rose-50 p-1">
                          <p className="text-[11px] font-medium text-rose-900">
                            Tentativas barradas ({negados.length})
                          </p>
                          <ul className="space-y-0.5">
                            {negados.map((ev) => (
                              <li key={ev.id} className="text-[11px] text-rose-900">
                                {dataHoraBR(ev.created)} — {ev.ator_nome || '—'}: {ev.motivo}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        O sistema não envia e-mail nem WhatsApp: o alerta é esta tela e o contador no menu. A
        escalada registra para quem o encaminhamento foi elevado; a cobrança é sua.
      </p>
    </div>
  )
}
