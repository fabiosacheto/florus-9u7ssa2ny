import { useState } from 'react'
import { AlertTriangle, CheckCircle2, CloudOff, Copy, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PedidoTrello } from '@/types/trello'

interface IntegracaoSimuladaProps {
  pedido: PedidoTrello
  onSalvar: (pedido: PedidoTrello) => Promise<void>
}

type FalhaSimulada = 'timeout' | 'indisponivel' | 'duplicidade'

const falhaLabels: Record<FalhaSimulada, string> = {
  timeout: 'Timeout',
  indisponivel: 'API indisponível',
  duplicidade: 'Duplicidade',
}

export function IntegracaoSimulada({ pedido, onSalvar }: IntegracaoSimuladaProps) {
  const [falha, setFalha] = useState<FalhaSimulada>('timeout')
  const [processando, setProcessando] = useState(false)
  const status = pedido.integracao_status || 'nao_enviado'
  const eventos = Array.isArray(pedido.eventos_integracao) ? pedido.eventos_integracao : []

  async function registrar(
    statusNovo: PedidoTrello['integracao_status'],
    tipo: string,
    detalhe: string,
    externalId?: string,
  ) {
    const evento = {
      event_id: `sim-${Date.now()}`,
      pedido_id: pedido.pedido_id,
      tipo,
      timestamp: new Date().toISOString(),
      ator: 'vendedor_teste',
      estado_anterior: status,
      estado_novo: statusNovo,
      detalhe,
      fonte: 'simulacao_local',
    }
    setProcessando(true)
    try {
      await onSalvar({
        ...pedido,
        integracao_status: statusNovo,
        integracao_external_id: externalId || pedido.integracao_external_id,
        eventos_integracao: [...eventos, evento],
      })
    } finally {
      setProcessando(false)
    }
  }

  function simularFalha() {
    const mensagem =
      falha === 'duplicidade'
        ? `Pedido ${pedido.pedido_id} já possui chave idempotente; nenhum segundo registro será criado.`
        : `${falhaLabels[falha]} simulado; pedido preservado para reconciliação.`
    registrar('erro', `falha_${falha}`, mensagem)
  }

  function reconciliar() {
    // O externalId determinístico demonstra idempotência no ambiente local.
    registrar(
      'sincronizado',
      'reconciliacao_manual',
      'Reconciliação concluída sem criar segundo registro.',
      pedido.integracao_external_id || `local:${pedido.pedido_id}`,
    )
  }

  return (
    <Card className="border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <RefreshCw className="h-4 w-4" /> Integração — simulação local
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Status:</span>
          <Badge variant="outline">{status}</Badge>
          {pedido.integracao_external_id && (
            <span className="font-mono text-muted-foreground">
              ID: {pedido.integracao_external_id}
            </span>
          )}
        </div>
        <p className="text-muted-foreground">
          Nenhuma chamada ao DataCrazy é feita aqui. O cenário usa o pedido_id como chave
          idempotente e registra eventos para reconciliação.
        </p>
        <div className="flex flex-wrap gap-2">
          <Select value={falha} onValueChange={(v) => setFalha(v as FalhaSimulada)}>
            <SelectTrigger className="h-8 w-[175px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(falhaLabels) as FalhaSimulada[]).map((item) => (
                <SelectItem key={item} value={item}>
                  {falhaLabels[item]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={processando}
            onClick={simularFalha}
          >
            {falha === 'timeout' ? (
              <AlertTriangle className="mr-1 h-3.5 w-3.5" />
            ) : falha === 'indisponivel' ? (
              <CloudOff className="mr-1 h-3.5 w-3.5" />
            ) : (
              <Copy className="mr-1 h-3.5 w-3.5" />
            )}{' '}
            Simular falha
          </Button>
          <Button
            size="sm"
            className="h-8"
            disabled={processando || status === 'sincronizado'}
            onClick={reconciliar}
          >
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Reconciliar
          </Button>
        </div>
        {eventos.length > 0 && (
          <div className="rounded border bg-background/70 p-2">
            <strong>Eventos ({eventos.length})</strong>
            <div className="mt-1 max-h-24 space-y-1 overflow-auto">
              {eventos
                .slice(-4)
                .reverse()
                .map((evento: any) => (
                  <div
                    key={evento.event_id}
                    className="font-mono text-[10px] text-muted-foreground"
                  >
                    {evento.tipo} · {new Date(evento.timestamp).toLocaleString('pt-BR')} ·{' '}
                    {evento.detalhe}
                  </div>
                ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
