/* T-F4-001 + T-F4-002 (SPEC-4-001) — FILA DE OPORTUNIDADES.
   O que esta tela é: a lista das propostas enviadas que ainda aguardam desfecho, com a
   próxima ação de cada uma, há quantos dias está parada e quem passou do prazo (SLA).
   O que ela NÃO é: não envia mensagem, não negocia e não fecha nada — quem age é o vendedor,
   no WhatsApp, e o que ele fez fica registrado no sistema.

   PROCESSO E DECISÕES DO CHAMPION:
     • SLA padrão = 3 dias, contado do envio registrado; configurável, troca auditada (26/11).
     • Fila: gestor/admin veem tudo; vendedor vê só as dele.
     • LEMBRETE SÓ NA TELA (T-F4-002): a próxima ação que vence hoje ou já venceu fica
       destacada aqui e o menu mostra o contador. Sem e-mail, sem WhatsApp, sem custo.
     • ADIAR/ENCERRAR/REABRIR: vendedor dono + gestor/admin; SEMPRE com motivo escrito.
       Adiar muda a data combinada; encerrar tira da fila sem apagar; reabrir devolve ao
       trabalho com o histórico anterior inteiro preservado na Trilha.
     • CONCLUIR registra que a ação foi feita — é o ato normal que tira a oportunidade da fila.

   LIÇÃO T-F3-005/T-F3-008: a fila não lista registros de prova (o servidor já os filtra). */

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
  ArrowLeft,
  BellRing,
  CalendarClock,
  Check,
  Clock,
  History,
  ListChecks,
  RefreshCw,
  RotateCcw,
  Timer,
  XCircle,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'
import AmostrasProposta from '@/components/AmostrasProposta'

interface ItemFila {
  followup_id: string
  record_id: string
  envio_id: string
  pedido_id: string
  cliente_nome: string
  documento_id: string
  documento_versao: number
  canal: string
  destinatario: string
  proxima_acao: string
  vendedor_id: string
  vendedor_nome: string
  sla_dias: number
  enviado_em: string
  prazo_em: string
  idade_dias: number
  dias_para_prazo: number
  atrasada: boolean
  vence_hoje: boolean
  adiamentos: number
  ultimo_motivo: string
  origem: string
}

interface Orfao {
  envio_id: string
  documento_id: string
  cliente_nome: string
  pedido_id: string
  destinatario: string
  vendedor_nome: string
  dono: string
  pendencia: string
}

interface Resposta {
  sla_vigente: number
  papel: string
  visao: 'todas' | 'minhas'
  total: number
  atrasadas: number
  vencem_hoje: number
  abertas: number
  vencidas: number
  orfaos: Orfao[]
  itens: ItemFila[]
}

interface EventoTrilha {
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
  pedido_id_ref: string
}

const canalLabel: Record<string, string> = { whatsapp: 'WhatsApp', email: 'E-mail' }

const ROTULO_ACAO: Record<string, string> = {
  adiar_followup: 'Adiou o prazo',
  encerrar_followup: 'Encerrou a oportunidade',
  reabrir_followup: 'Reabriu a oportunidade',
  concluir_followup: 'Concluiu a próxima ação',
  criar_followup: 'Criou a próxima ação',
  configurar_sla: 'Alterou o prazo padrão',
}

function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.length <= 10 ? iso + 'T00:00:00' : iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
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

function idadeTexto(dias: number) {
  if (dias <= 0) return 'hoje'
  return dias === 1 ? '1 dia parada' : `${dias} dias parada`
}

function prazoTexto(item: ItemFila) {
  if (!item.prazo_em) return 'sem prazo'
  if (item.atrasada) {
    const dias = Math.abs(item.dias_para_prazo)
    if (dias === 0) return 'atrasada desde ontem'
    return dias === 1 ? '1 dia de atraso' : `${dias} dias de atraso`
  }
  if (item.vence_hoje) return 'vence hoje'
  return item.dias_para_prazo === 1 ? 'vence amanhã' : `vence em ${item.dias_para_prazo} dias`
}

type Acao = 'adiar' | 'concluir' | 'encerrar' | 'reabrir'

interface FilaOportunidadesProps {
  onVoltar: () => void
}

export default function FilaOportunidades({ onVoltar }: FilaOportunidadesProps) {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [somenteAtrasadas, setSomenteAtrasadas] = useState(false)
  const [erro, setErro] = useState('')

  // configuração do SLA (gestor/admin)
  const [editandoSla, setEditandoSla] = useState(false)
  const [novoSla, setNovoSla] = useState('')
  const [motivoSla, setMotivoSla] = useState('')
  const [configId, setConfigId] = useState('')
  const [salvandoSla, setSalvandoSla] = useState(false)

  // ação aberta no cartão (uma por vez: o formulário abre ONDE o vendedor está olhando)
  const [acaoAberta, setAcaoAberta] = useState<{ id: string; acao: Acao } | null>(null)
  const [motivoAcao, setMotivoAcao] = useState('')
  const [novaData, setNovaData] = useState('')
  const [erroAcao, setErroAcao] = useState('')
  const [salvandoAcao, setSalvandoAcao] = useState(false)

  // histórico (Trilha) de uma oportunidade
  const [historicoDe, setHistoricoDe] = useState<string>('')
  const [historico, setHistorico] = useState<EventoTrilha[]>([])
  const [historicoNegados, setHistoricoNegados] = useState<EventoTrilha[]>([])
  const [erroHistorico, setErroHistorico] = useState('')
  const [carregandoHistorico, setCarregandoHistorico] = useState(false)

  const veTudo = podeVerTudo()

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const resp = await pb.send<Resposta>(
        '/fila-oportunidades' + (somenteAtrasadas ? '?atrasadas=1' : ''),
        { method: 'GET' },
      )
      setDados(resp)
    } catch (e) {
      const msg =
        (e as { message?: string })?.message || 'Não foi possível carregar a fila de oportunidades.'
      setErro(msg)
    } finally {
      setCarregando(false)
    }
  }, [somenteAtrasadas])

  useEffect(() => {
    carregar()
  }, [carregar])

  useEffect(() => {
    if (!veTudo) return
    let ativo = true
    pb.collection('config_followup')
      .getFirstListItem('chave = "followup"')
      .then((r) => {
        if (ativo) setConfigId(r.id)
      })
      .catch(() => {})
    return () => {
      ativo = false
    }
  }, [veTudo])

  const itens = useMemo(() => dados?.itens || [], [dados])
  const orfaos = useMemo(() => dados?.orfaos || [], [dados])

  async function salvarSla() {
    const dias = parseInt(novoSla, 10)
    if (isNaN(dias) || dias < 1 || dias > 365) {
      toast({
        title: 'Número inválido',
        description: 'Informe de 1 a 365 dias.',
        variant: 'destructive',
      })
      return
    }
    if (motivoSla.trim().length < 10) {
      toast({
        title: 'Falta o motivo',
        description: 'Explique em pelo menos 10 caracteres por que o prazo está mudando.',
        variant: 'destructive',
      })
      return
    }
    if (!configId) {
      toast({
        title: 'Configuração não encontrada',
        description: 'Recarregue a tela e tente de novo.',
        variant: 'destructive',
      })
      return
    }
    setSalvandoSla(true)
    try {
      await pb.collection('config_followup').update(configId, {
        sla_dias: dias,
        motivo: motivoSla.trim(),
      })
      setEditandoSla(false)
      setMotivoSla('')
      setNovoSla('')
      await carregar()
      toast({
        title: 'Prazo atualizado',
        description: `O prazo padrão passou a ser de ${dias} dias. A mudança ficou registrada na Trilha.`,
      })
    } catch (e) {
      toast({
        title: 'Não foi possível alterar o prazo',
        description: (e as { message?: string })?.message || 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvandoSla(false)
    }
  }

  function abrirAcao(id: string, acao: Acao) {
    setAcaoAberta({ id, acao })
    setMotivoAcao('')
    setNovaData('')
    setErroAcao('')
    setHistoricoDe('')
    // data sugerida: amanhã + SLA, só como ponto de partida (o vendedor decide)
    const d = new Date()
    d.setDate(d.getDate() + (dados?.sla_vigente || 3))
    setNovaData(d.toISOString().slice(0, 10))
  }

  async function executarAcao(item: ItemFila, acao: Acao) {
    setErroAcao('')
    if (acao !== 'concluir' && motivoAcao.trim().length < 10) {
      setErroAcao('Escreva o motivo com pelo menos 10 caracteres — ele fica na Trilha.')
      return
    }
    if (acao === 'adiar' && !novaData) {
      setErroAcao('Informe a nova data combinada com o cliente.')
      return
    }
    setSalvandoAcao(true)
    try {
      const body: Record<string, unknown> = { acao, motivo: motivoAcao.trim() }
      if (acao === 'adiar') body.nova_data = novaData
      await pb.collection('followups').update(item.record_id, body)
      setAcaoAberta(null)
      setMotivoAcao('')
      await carregar()
      const rotulo =
        acao === 'adiar'
          ? 'Prazo adiado'
          : acao === 'concluir'
            ? 'Próxima ação concluída'
            : acao === 'encerrar'
              ? 'Oportunidade encerrada'
              : 'Oportunidade reaberta'
      toast({
        title: rotulo,
        description:
          acao === 'adiar'
            ? 'A nova data e o motivo ficaram registrados na Trilha.'
            : 'O que aconteceu ficou registrado na Trilha.',
      })
    } catch (e) {
      setErroAcao((e as { message?: string })?.message || 'A ação não foi registrada.')
    } finally {
      setSalvandoAcao(false)
    }
  }

  async function verHistorico(item: ItemFila) {
    if (historicoDe === item.record_id) {
      setHistoricoDe('')
      setHistorico([])
      setErroHistorico('')
      return
    }
    setHistoricoDe(item.record_id)
    setHistorico([])
    setErroHistorico('')
    setCarregandoHistorico(true)
    try {
      // Rota própria do servidor: filtra pela OPORTUNIDADE (`followup_id_ref`), confere a
      // posse e separa o que aconteceu do que foi negado.
      // DEFEITO CORRIGIDO (26/11): antes eu filtrava a Trilha pelo PEDIDO e mandava o filtro
      // já codificado — o SDK codificava de novo, a API respondia 400 e o catch vazio
      // mostrava "Nenhum evento registrado ainda". Nunca esconder falha de leitura.
      const resp = await pb.send<{
        itens: EventoTrilha[]
        negados: EventoTrilha[]
        total: number
        tentativas_negadas: number
      }>(`/followup-historico?followup=${encodeURIComponent(item.record_id)}`, { method: 'GET' })
      setHistorico(resp.itens || [])
      setHistoricoNegados(resp.negados || [])
    } catch (e) {
      setErroHistorico(
        (e as { message?: string })?.message ||
          'Não foi possível ler o histórico desta oportunidade.',
      )
    } finally {
      setCarregandoHistorico(false)
    }
  }

  if (carregando && !dados) {
    return (
      <div className="container mx-auto max-w-5xl p-6">
        <p className="text-muted-foreground">Carregando a fila de oportunidades...</p>
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      {/* ---------- CABEÇALHO ---------- */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Fila de oportunidades</h1>
          <p className="text-sm text-muted-foreground">
            As propostas enviadas que ainda aguardam resposta do cliente. O sistema organiza; você
            age no WhatsApp e registra o resultado.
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
          {erro}
        </div>
      )}

      {/* ---------- AVISO DE LEMBRETE (só na tela — decisão do champion) ---------- */}
      {((dados?.vencidas ?? 0) > 0 || (dados?.vencem_hoje ?? 0) > 0) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <BellRing className="mt-0.5 h-4 w-4 text-amber-700" />
          <div className="text-sm text-amber-950">
            <p className="font-medium">Seu lembrete de hoje</p>
            <p>
              {(dados?.vencidas ?? 0) > 0 && (
                <>
                  <strong>{dados?.vencidas}</strong>{' '}
                  {(dados?.vencidas ?? 0) === 1
                    ? 'oportunidade já passou do prazo combinado'
                    : 'oportunidades já passaram do prazo combinado'}
                  {(dados?.vencem_hoje ?? 0) > 0 ? ' e ' : '.'}{' '}
                </>
              )}
              {(dados?.vencem_hoje ?? 0) > 0 && (
                <>
                  <strong>{dados?.vencem_hoje}</strong>{' '}
                  {(dados?.vencem_hoje ?? 0) === 1 ? 'vence hoje.' : 'vencem hoje.'}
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
            <p className="text-xs text-muted-foreground">Oportunidades aguardando</p>
            <p className="text-2xl font-semibold">{dados?.total ?? 0}</p>
            <p className="text-xs text-muted-foreground">
              {dados?.visao === 'todas' ? 'todas as carteiras' : 'só as suas'}
            </p>
          </CardContent>
        </Card>
        <Card className={(dados?.atrasadas ?? 0) > 0 ? 'border-amber-300 bg-amber-50' : ''}>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Passaram do prazo</p>
            <p className="text-2xl font-semibold">{dados?.atrasadas ?? 0}</p>
            <p className="text-xs text-muted-foreground">sem resposta além do combinado</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Prazo padrão (SLA)</p>
            <p className="text-2xl font-semibold">{dados?.sla_vigente ?? 3} dias</p>
            <p className="text-xs text-muted-foreground">contados da data do envio</p>
          </CardContent>
        </Card>
      </div>

      {/* ---------- AÇÕES DA FILA (bloco próprio, com legenda) ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListChecks className="h-4 w-4" />
            Ações da fila
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            <strong>Mostrar só as atrasadas</strong> filtra a lista para quem passou do prazo.{' '}
            <strong>Alterar o prazo padrão</strong> muda o SLA usado nas próximas oportunidades —
            esta ação é de gestor e administrador. Cada oportunidade tem os seus próprios botões,
            dentro do cartão dela.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={somenteAtrasadas ? 'default' : 'outline'}
              onClick={() => setSomenteAtrasadas((v) => !v)}
            >
              <Timer className="mr-1 h-3.5 w-3.5" />
              {somenteAtrasadas ? 'Mostrando só as atrasadas' : 'Mostrar só as atrasadas'}
            </Button>
            {veTudo && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditandoSla((v) => !v)
                  setNovoSla(String(dados?.sla_vigente ?? 3))
                }}
              >
                <Clock className="mr-1 h-3.5 w-3.5" />
                {editandoSla ? 'Fechar alteração do prazo' : 'Alterar o prazo padrão'}
              </Button>
            )}
          </div>

          {editandoSla && veTudo && (
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="grid gap-2 sm:grid-cols-[140px_1fr]">
                <div>
                  <Label htmlFor="sla-dias">Prazo em dias</Label>
                  <Input
                    id="sla-dias"
                    type="number"
                    min={1}
                    max={365}
                    value={novoSla}
                    onChange={(e) => setNovoSla(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="sla-motivo">Motivo da mudança (obrigatório)</Label>
                  <Textarea
                    id="sla-motivo"
                    rows={2}
                    placeholder="Ex.: o cliente pediu mais tempo para analisar com o sócio"
                    value={motivoSla}
                    onChange={(e) => setMotivoSla(e.target.value)}
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Button size="sm" onClick={salvarSla} disabled={salvandoSla}>
                  {salvandoSla ? 'Salvando...' : 'Salvar prazo'}
                </Button>
                <span className="text-xs text-muted-foreground">
                  A troca registra o valor anterior e o novo na Trilha.
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- ENVIOS SEM PRÓXIMA AÇÃO ---------- */}
      {orfaos.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base text-amber-900">
              <AlertTriangle className="h-4 w-4" />
              Envios sem próxima ação ({orfaos.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground">
              O envio foi registrado, mas a próxima ação não nasceu. O dono aparece em cada linha —
              gestor ou administrador pode recriá-la pelo sistema, com motivo registrado.
            </p>
            <ul className="space-y-1 text-sm">
              {orfaos.map((o) => (
                <li key={o.envio_id} className="rounded border p-2">
                  <span className="font-mono text-xs text-muted-foreground">{o.envio_id}</span> ·{' '}
                  {o.cliente_nome || o.pedido_id || '—'} · proposta {o.documento_id || '—'}
                  <span className="block text-xs text-muted-foreground">Dono: {o.dono}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* ---------- LISTA ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            {veTudo ? 'Todas as oportunidades' : 'Minhas oportunidades'} ({itens.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {itens.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma oportunidade aguardando resposta
              {somenteAtrasadas ? ' fora do prazo' : ' no momento'}.
            </p>
          ) : (
            <div className="max-h-[600px] space-y-3 overflow-y-auto pr-1">
              {itens.map((item) => {
                const abertaAqui = acaoAberta?.id === item.record_id
                return (
                  <div
                    key={item.record_id}
                    className={
                      'rounded-lg border p-3 ' +
                      (item.atrasada || item.vence_hoje
                        ? 'border-amber-300 bg-amber-50'
                        : 'bg-white')
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{item.cliente_nome || 'Sem cliente'}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {item.followup_id}
                        </span>
                        {item.atrasada ? (
                          <Badge className="bg-amber-200 text-amber-950">
                            <AlertTriangle className="mr-1 h-3 w-3" />
                            {prazoTexto(item)}
                          </Badge>
                        ) : item.vence_hoje ? (
                          <Badge className="bg-amber-100 text-amber-900">
                            <BellRing className="mr-1 h-3 w-3" />
                            {prazoTexto(item)}
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-100 text-emerald-900">
                            {prazoTexto(item)}
                          </Badge>
                        )}
                        {item.adiamentos > 0 && (
                          <Badge className="bg-neutral-100 text-neutral-700">
                            <History className="mr-1 h-3 w-3" />
                            {item.adiamentos === 1
                              ? 'adiada 1 vez'
                              : `adiada ${item.adiamentos} vezes`}
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {idadeTexto(item.idade_dias)}
                      </span>
                    </div>

                    <p className="mt-2 text-sm">
                      <span className="text-muted-foreground">Próxima ação:</span>{' '}
                      {item.proxima_acao}
                    </p>

                    <Separator className="my-2" />

                    <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                      <p>
                        Proposta {item.documento_id} · v{item.documento_versao} · envio{' '}
                        <span className="font-mono">{item.envio_id}</span>
                      </p>
                      <p>
                        Enviada em {dataBR(item.enviado_em)} por{' '}
                        {canalLabel[item.canal] || item.canal || '—'}
                      </p>
                      <p>Para: {item.destinatario || '—'}</p>
                      <p>
                        Responsável: {item.vendedor_nome || '—'} · prazo {item.sla_dias} dias (
                        {dataBR(item.prazo_em)})
                      </p>
                    </div>

                    {/* ---------- AÇÕES DESTA OPORTUNIDADE (bloco próprio, rótulos exatos) ---------- */}
                    <div className="mt-3 rounded-md border bg-white/70 p-2">
                      <p className="text-[11px] text-muted-foreground">
                        <strong>Concluir</strong> registra que você falou com o cliente.{' '}
                        <strong>Adiar</strong> muda a data combinada (com motivo).{' '}
                        <strong>Encerrar</strong> tira da fila sem apagar.{' '}
                        <strong>Histórico</strong> mostra tudo o que já aconteceu.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => abrirAcao(item.record_id, 'concluir')}
                        >
                          <Check className="mr-1 h-3.5 w-3.5" />
                          Concluir
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => abrirAcao(item.record_id, 'adiar')}
                        >
                          <CalendarClock className="mr-1 h-3.5 w-3.5" />
                          Adiar
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => abrirAcao(item.record_id, 'encerrar')}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          Encerrar
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => verHistorico(item)}>
                          <History className="mr-1 h-3.5 w-3.5" />
                          {historicoDe === item.record_id ? 'Fechar histórico' : 'Histórico'}
                        </Button>
                      </div>

                      {abertaAqui && acaoAberta && (
                        <div className="mt-2 rounded border bg-muted/30 p-2">
                          <p className="text-sm font-medium">
                            {acaoAberta.acao === 'concluir'
                              ? 'Concluir a próxima ação'
                              : acaoAberta.acao === 'adiar'
                                ? 'Adiar o prazo'
                                : 'Encerrar a oportunidade'}
                          </p>
                          <p className="mb-2 text-xs text-muted-foreground">
                            {acaoAberta.acao === 'concluir'
                              ? 'Registra que a conversa com o cliente aconteceu. O motivo é opcional.'
                              : acaoAberta.acao === 'adiar'
                                ? 'O cliente pediu mais tempo? Escolha a nova data e diga por quê — fica na Trilha.'
                                : 'Encerrar não apaga: a oportunidade sai da fila e o histórico fica. Diga por quê.'}
                          </p>
                          {acaoAberta.acao === 'adiar' && (
                            <div className="mb-2">
                              <Label htmlFor="nova-data">Nova data combinada</Label>
                              <Input
                                id="nova-data"
                                type="date"
                                value={novaData}
                                onChange={(e) => setNovaData(e.target.value)}
                              />
                            </div>
                          )}
                          {acaoAberta.acao !== 'concluir' && (
                            <div className="mb-2">
                              <Label htmlFor="motivo-acao">
                                Motivo{' '}
                                {acaoAberta.acao === 'adiar' ? 'do adiamento' : 'do encerramento'}{' '}
                                (obrigatório)
                              </Label>
                              <Textarea
                                id="motivo-acao"
                                rows={2}
                                placeholder="Ex.: o cliente vai avaliar com o sócio e responde na semana que vem"
                                value={motivoAcao}
                                onChange={(e) => setMotivoAcao(e.target.value)}
                              />
                            </div>
                          )}
                          {erroAcao && (
                            <p className="mb-2 rounded bg-rose-50 p-2 text-xs text-rose-900">
                              {erroAcao}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              onClick={() => executarAcao(item, acaoAberta.acao)}
                              disabled={salvandoAcao}
                            >
                              {salvandoAcao
                                ? 'Registrando...'
                                : acaoAberta.acao === 'concluir'
                                  ? 'Registrar conclusão'
                                  : acaoAberta.acao === 'adiar'
                                    ? 'Salvar novo prazo'
                                    : 'Encerrar oportunidade'}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setAcaoAberta(null)}>
                              Cancelar
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* ---------- AMOSTRAS (T-F4-003) ---------- */}
                    <AmostrasProposta followupRecordId={item.record_id} />

                    {/* ---------- HISTÓRICO ---------- */}
                    {historicoDe === item.record_id && (
                      <div className="mt-2 rounded-md border bg-muted/20 p-2">
                        <p className="mb-1 text-xs font-medium">
                          Histórico desta oportunidade
                          {historico.length > 0 && (
                            <span className="ml-1 font-normal text-muted-foreground">
                              ({historico.length}{' '}
                              {historico.length === 1 ? 'registro' : 'registros'})
                            </span>
                          )}
                        </p>
                        {carregandoHistorico ? (
                          <p className="text-xs text-muted-foreground">Carregando...</p>
                        ) : erroHistorico ? (
                          <div className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
                            <strong>Não consegui ler o histórico.</strong> {erroHistorico}
                            <button
                              type="button"
                              className="ml-1 underline"
                              onClick={() => verHistorico(item)}
                            >
                              Tentar de novo
                            </button>
                          </div>
                        ) : historico.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Nenhuma mudança registrada nesta oportunidade ainda.
                          </p>
                        ) : (
                          <ul className="max-h-48 space-y-1 overflow-y-auto">
                            {historico.map((ev) => (
                              <li key={ev.id} className="rounded border bg-white p-1.5 text-xs">
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {dataHoraBR(ev.created)}
                                </span>{' '}
                                · <strong>{ROTULO_ACAO[ev.acao] || ev.acao}</strong>
                                {ev.campo === 'prazo_em' ? (
                                  <span className="text-muted-foreground">
                                    {' '}
                                    (prazo {dataBR(ev.antes)} → {dataBR(ev.depois)})
                                  </span>
                                ) : ev.antes || ev.depois ? (
                                  <span className="text-muted-foreground">
                                    {' '}
                                    ({ev.antes || '—'} → {ev.depois || '—'})
                                  </span>
                                ) : null}
                                {ev.motivo ? (
                                  <span className="block">Motivo: {ev.motivo}</span>
                                ) : null}
                                <span className="block text-muted-foreground">
                                  por {ev.ator_nome || '—'} · {ev.ator_papel || '—'}
                                </span>
                              </li>
                            ))}
                            {historicoNegados.length > 0 && (
                              <li className="rounded border border-dashed bg-white p-1.5 text-xs text-muted-foreground">
                                {historicoNegados.length === 1
                                  ? '1 tentativa foi recusada pelo sistema (sem motivo ou sem permissão) — não alterou nada.'
                                  : `${historicoNegados.length} tentativas foram recusadas pelo sistema (sem motivo ou sem permissão) — não alteraram nada.`}
                              </li>
                            )}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Esta fila não envia mensagem, não negocia e não fecha nada. Ela mostra o que está parado e
        de quem é a vez — o contato com o cliente continua sendo seu, no WhatsApp.
      </p>
    </div>
  )
}
