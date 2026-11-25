/* T-F4-001 (SPEC-4-001) — FILA DE OPORTUNIDADES.
   O que esta tela é: a lista das propostas enviadas que ainda aguardam desfecho, com a
   próxima ação de cada uma, há quantos dias está parada e quem passou do prazo (SLA).
   O que ela NÃO é: não envia mensagem, não negocia e não fecha nada — quem age é o vendedor,
   no WhatsApp, e o que ele fez fica registrado no sistema.

   PROCESSO DO CHAMPION:
     • SLA padrão = 3 dias, contado do envio registrado; configurável, troca auditada (26/11).
     • Fila: gestor/admin veem tudo; vendedor vê só as dele (o servidor aplica a regra e a RLS
       reforça — esta tela não decide visibilidade, ela mostra o que o servidor devolveu).
     • Atraso é INFORMAÇÃO, não cobrança: mostra o atraso sem alarme, sem contador de culpa.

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
import { AlertTriangle, ArrowLeft, Clock, ListChecks, RefreshCw, Timer } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'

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
  orfaos: Orfao[]
  itens: ItemFila[]
}

const canalLabel: Record<string, string> = { whatsapp: 'WhatsApp', email: 'E-mail' }

function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.length <= 10 ? iso + 'T00:00:00' : iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function idadeTexto(dias: number) {
  if (dias <= 0) return 'hoje'
  return dias === 1 ? '1 dia parada' : `${dias} dias parada`
}

function atrasoTexto(item: ItemFila) {
  if (!item.prazo_em) return 'sem prazo'
  if (!item.atrasada) {
    if (item.dias_para_prazo === 0) return 'vence hoje'
    return item.dias_para_prazo === 1 ? 'vence amanhã' : `vence em ${item.dias_para_prazo} dias`
  }
  const dias = Math.abs(item.dias_para_prazo)
  if (dias === 0) return 'atrasada desde ontem'
  return dias === 1 ? '1 dia de atraso' : `${dias} dias de atraso`
}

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

  const veTudo = podeVerTudo()

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const resp = await pb.send<Resposta>(
        '/backend/v1/fila-oportunidades' + (somenteAtrasadas ? '?atrasadas=1' : ''),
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

  // id do registro de configuração (para o formulário do SLA)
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
            esta ação é de gestor e administrador.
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

      {/* ---------- ENVIOS SEM PRÓXIMA AÇÃO (pendência nomeada) ---------- */}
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
            <div className="max-h-[560px] space-y-3 overflow-y-auto pr-1">
              {itens.map((item) => (
                <div
                  key={item.record_id}
                  className={
                    'rounded-lg border p-3 ' +
                    (item.atrasada ? 'border-amber-300 bg-amber-50' : 'bg-white')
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
                          {atrasoTexto(item)}
                        </Badge>
                      ) : (
                        <Badge className="bg-emerald-100 text-emerald-900">
                          {atrasoTexto(item)}
                        </Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {idadeTexto(item.idade_dias)}
                    </span>
                  </div>

                  <p className="mt-2 text-sm">
                    <span className="text-muted-foreground">Próxima ação:</span> {item.proxima_acao}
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
                </div>
              ))}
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
