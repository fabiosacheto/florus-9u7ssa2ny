/* T-F5-05 (SPEC-5-001) — INDICADORES DE TEMPO COM FONTE E COBERTURA.

   As duas decisões do champion em 08/12/2026:
     1. São DOIS tempos, e ele corrigiu a régua no meio da análise:
        · TEMPO 1 — do REGISTRO DO PEDIDO até a proposta criada;
        · TEMPO 2 — da proposta criada até o envio ao cliente.
     2. O tempo 1 usa o registro do pedido como referência, porque o sistema NÃO guarda o momento
        do atendimento. Por isso a tela é obrigada a chamá-lo "do registro do pedido até a
        proposta" e a dizer que não é o atendimento — dar ao número um nome que ele não tem
        seria mentir com precisão.

   REGRAS QUE VALEM AQUI:
     • Todo número sai com FÓRMULA, FONTE, PERÍODO, n e COBERTURA ao lado. Sem isso, é opinião.
     • Ausência NUNCA vira zero: aparece "não calculável" com o MOTIVO e o que falta.
     • Pedido de ENSAIO não entra em resultado real — nem o arquivado, nem o de demonstração.
     • Meta de 24 h úteis (D2, 02/10/2026) vai como LINHA DE COMPARAÇÃO, nunca no lugar do medido.
     • Feriado não é descontado do cálculo de horas úteis, e a tela declara esse limite.
*/

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AlertTriangle, ArrowLeft, Calculator, Clock, Info, RefreshCw } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { horasUteis, META_TEMPO_PROPOSTA, parseUtc, fmtDataHora } from '@/lib/baseline'

interface Props {
  onVoltar: () => void
}

/** Prefixos de pedido que NUNCA entram em resultado real. */
const PREFIXOS_ENSAIO = ['CICLO', 'PROVA', 'TESTE', 'T50', 'CP-F', 'DEMO', 'LIMPEZA']

function ehEnsaio(pedidoId: string) {
  const p = String(pedidoId || '').toUpperCase()
  return PREFIXOS_ENSAIO.some((pre) => p.indexOf(pre) === 0)
}

interface PedidoLido {
  pedido_id: string
  created: string
  arquivado?: boolean
  substituido_por?: string
}

interface PropostaLida {
  proposta_id: string
  pedido_id: string
  created: string
  estado: string
  substituido_por?: string
  revisado_em?: string
}

interface EnvioLido {
  envio_id: string
  pedido_id: string
  documento_id: string
  enviado_em: string
  observacoes?: string
}

interface FechamentoLido {
  fechamento_id: string
  pedido_id: string
  estado: string
  encerrado_em?: string
}

interface Caso {
  pedido_id: string
  proposta_id: string
  envio_id: string
  registro_em: Date
  proposta_em: Date
  enviado_em: Date
  horas_corridas: number
  horas_uteis: number
  dentro_da_meta: boolean
}

export default function IndicadoresTempo({ onVoltar }: Props) {
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [pedidos, setPedidos] = useState<PedidoLido[]>([])
  const [propostas, setPropostas] = useState<PropostaLida[]>([])
  const [envios, setEnvios] = useState<EnvioLido[]>([])
  const [fechamentos, setFechamentos] = useState<FechamentoLido[]>([])

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const [ps, pr, en, fe] = await Promise.all([
        pb.collection('pedidos').getFullList<PedidoLido>({
          sort: '-created',
          fields: 'pedido_id,created,arquivado,substituido_por',
        }),
        pb.collection('propostas').getFullList<PropostaLida>({
          sort: '-created',
          fields: 'proposta_id,pedido_id,created,estado,substituido_por,revisado_em',
        }),
        pb.collection('envios').getFullList<EnvioLido>({
          sort: '-created',
          fields: 'envio_id,pedido_id,documento_id,enviado_em,observacoes',
        }),
        pb.collection('fechamentos').getFullList<FechamentoLido>({
          sort: '-created',
          fields: 'fechamento_id,pedido_id,estado,encerrado_em',
        }),
      ])
      setPedidos(ps)
      setPropostas(pr)
      setEnvios(en)
      setFechamentos(fe)
    } catch (e) {
      // Falha de leitura é EXIBIDA, nunca mascarada como "sem dados".
      setErro(
        (e as { message?: string })?.message ||
          'Não foi possível ler as fontes. Os indicadores ficaram em branco de propósito: número sem fonte não é publicado.',
      )
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  // ---- base: pedidos reais vivos (nem arquivado, nem substituído, nem de ensaio)
  const base = useMemo(() => {
    const reais = pedidos.filter(
      (p) => !p.arquivado && !p.substituido_por && !ehEnsaio(p.pedido_id),
    )
    // a conta FECHA: os 181 precisam ser a soma das parcelas abaixo, senão a cobertura mente
    const arqEnsaio = pedidos.filter((p) => p.arquivado && ehEnsaio(p.pedido_id)).length
    const arqReal = pedidos.filter((p) => p.arquivado && !ehEnsaio(p.pedido_id)).length
    const substituidos = pedidos.filter(
      (p) => !p.arquivado && !!p.substituido_por && !ehEnsaio(p.pedido_id),
    ).length
    const ensaioVivo = pedidos.filter((p) => !p.arquivado && ehEnsaio(p.pedido_id)).length
    return {
      reais,
      arquivados: arqEnsaio + arqReal,
      // parcelas EXCLUSIVAS: o de ensaio arquivado não entra em "arquivado real"
      arqReal,
      arqEnsaio,
      substituidos,
      ensaioVivo,
      fora: arqEnsaio + arqReal + substituidos + ensaioVivo,
    }
  }, [pedidos])

  // ---- tempo 2 (completo): proposta criada → envio, só de pedido da base
  const casos = useMemo<Caso[]>(() => {
    const idsBase = new Set(base.reais.map((p) => p.pedido_id))
    const out: Caso[] = []
    for (const env of envios) {
      if (!idsBase.has(env.pedido_id)) continue
      // envio marcado como DUPLICADO é registro repetido do mesmo ato: contar os dois
      // duplicaria o fato. O sistema marca assim desde a T-F4-007.
      if (
        String(env.observacoes || '')
          .toUpperCase()
          .indexOf('DUPLICADO') >= 0
      )
        continue
      const prop = propostas.find((p) => p.proposta_id === env.documento_id && !p.substituido_por)
      if (!prop) continue
      const ped = base.reais.find((p) => p.pedido_id === env.pedido_id)
      if (!ped) continue
      const criada = parseUtc(prop.created)
      const enviada = parseUtc(env.enviado_em)
      if (isNaN(criada.getTime()) || isNaN(enviada.getTime())) continue
      if (enviada.getTime() < criada.getTime()) continue // tempo negativo nunca é publicado
      const uteis = horasUteis(criada, enviada)
      out.push({
        pedido_id: env.pedido_id,
        proposta_id: prop.proposta_id,
        envio_id: env.envio_id,
        registro_em: parseUtc(ped.created),
        proposta_em: criada,
        enviado_em: enviada,
        horas_corridas: Math.round(((enviada.getTime() - criada.getTime()) / 3600000) * 100) / 100,
        horas_uteis: uteis,
        dentro_da_meta:
          uteis <= META_TEMPO_PROPOSTA.meta_horas_uteis * (1 + META_TEMPO_PROPOSTA.tolerancia),
      })
    }
    return out
  }, [base, envios, propostas])

  // ---- tempo 1 (registro do pedido → proposta), só onde existe proposta real
  const casosT1 = useMemo(() => {
    const idsBase = new Set(base.reais.map((p) => p.pedido_id))
    const out: {
      pedido_id: string
      proposta_id: string
      horas: number
      dias: number
      registro_em: Date
      proposta_em: Date
    }[] = []
    // UMA linha por pedido: a proposta VIVA mais recente. O pedido Florus tem duas propostas
    // vivas em rascunho e aparecia duas vezes na tabela — duas linhas do mesmo pedido confundem
    // a leitura de um indicador de processo.
    const ultimaPorPedido: Record<string, PropostaLida> = {}
    for (const p of propostas) {
      if (p.substituido_por) continue
      const atual = ultimaPorPedido[p.pedido_id]
      if (!atual || parseUtc(p.created).getTime() > parseUtc(atual.created).getTime()) {
        ultimaPorPedido[p.pedido_id] = p
      }
    }
    for (const prop of Object.values(ultimaPorPedido)) {
      if (!idsBase.has(prop.pedido_id)) continue
      if (ehEnsaio(prop.proposta_id)) continue
      const ped = base.reais.find((p) => p.pedido_id === prop.pedido_id)
      if (!ped) continue
      const registro = parseUtc(ped.created)
      const criada = parseUtc(prop.created)
      if (isNaN(registro.getTime()) || isNaN(criada.getTime())) continue
      if (criada.getTime() < registro.getTime()) continue
      out.push({
        pedido_id: prop.pedido_id,
        proposta_id: prop.proposta_id,
        horas: horasUteis(registro, criada),
        dias: Math.round(((criada.getTime() - registro.getTime()) / 86400000) * 10) / 10,
        registro_em: registro,
        proposta_em: criada,
      })
    }
    return out
  }, [base, propostas])

  const mediaUteis =
    casos.length > 0
      ? Math.round((casos.reduce((s, c) => s + c.horas_uteis, 0) / casos.length) * 100) / 100
      : 0

  const encerradosReais = useMemo(() => {
    const idsBase = new Set(base.reais.map((p) => p.pedido_id))
    return fechamentos.filter((f) => f.estado === 'encerrado' && idsBase.has(f.pedido_id))
  }, [base, fechamentos])

  // a cobertura FECHA: as parcelas não se sobrepõem e somam exatamente o total lido
  const cobertura = `${base.reais.length} pedido(s) real(is) de ${pedidos.length} lidos · fora da conta: ${base.arqReal} arquivado(s), ${base.arqEnsaio} arquivado(s) de demonstração, ${base.substituidos} substituído(s) e ${base.ensaioVivo} de demonstração ativo(s)`

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Indicadores de tempo</h1>
          <p className="text-sm text-muted-foreground">
            Os dois tempos da proposta, com a fonte e a cobertura ao lado de cada número. Onde não
            há dado, aparece a lacuna e o motivo — nunca zero.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={carregar} disabled={carregando}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {carregando ? 'Lendo…' : 'Atualizar'}
          </Button>
          <Button variant="outline" onClick={onVoltar}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Voltar
          </Button>
        </div>
      </div>

      {erro && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {/* ---------- a base: de onde vem o número ---------- */}
      <Card className="border-2 border-slate-300">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">De onde vem o número</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p>{cobertura}</p>
          <p className="text-xs text-muted-foreground">
            Pedido de demonstração, arquivado e substituído ficam fora da conta. Sem esse filtro, o
            indicador somaria todo o histórico de ensaio e todo pedido já substituído como se fossem
            casos reais — e nasceria contaminado.
          </p>
        </CardContent>
      </Card>

      {/* ---------- TEMPO 2 ---------- */}
      <Card className="border-2 border-slate-300">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4" />
            Tempo 2 — da proposta criada até o envio ao cliente
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {casos.length === 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-semibold">Não calculável no momento</p>
              <p className="mt-1">
                Falta um caso com proposta e envio registrados num pedido real. Sem os dois eventos,
                não há intervalo para medir.
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Média em horas úteis
                  </p>
                  <p className="text-2xl font-semibold">{mediaUteis} h</p>
                  <p className="text-xs text-muted-foreground">
                    n = {casos.length} proposta(s) enviada(s)
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Meta (D2, 02/10/2026)
                  </p>
                  <p className="text-2xl font-semibold">
                    {META_TEMPO_PROPOSTA.meta_horas_uteis} h úteis
                  </p>
                  <p className="text-xs text-muted-foreground">
                    tolerância ±{Math.round(META_TEMPO_PROPOSTA.tolerancia * 100)}%
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Situação</p>
                  <p className="text-lg font-semibold">
                    {casos.filter((c) => c.dentro_da_meta).length} de {casos.length} dentro da meta
                  </p>
                  <p className="text-xs text-muted-foreground">
                    a meta é linha de comparação, não o medido
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="px-3 py-2 text-left font-medium">Pedido</th>
                      <th className="px-3 py-2 text-left font-medium">Proposta</th>
                      <th className="px-3 py-2 text-left font-medium">Criada em</th>
                      <th className="px-3 py-2 text-left font-medium">Enviada em</th>
                      <th className="px-3 py-2 text-right font-medium">Horas corridas</th>
                      <th className="px-3 py-2 text-right font-medium">Horas úteis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {casos.map((c) => (
                      <tr key={c.envio_id} className="border-t">
                        <td className="px-3 py-2 font-mono text-xs">{c.pedido_id}</td>
                        <td className="px-3 py-2 font-mono text-xs">{c.proposta_id}</td>
                        <td className="px-3 py-2 text-xs">{fmtDataHora(c.proposta_em)}</td>
                        <td className="px-3 py-2 text-xs">{fmtDataHora(c.enviado_em)}</td>
                        <td className="px-3 py-2 text-right text-xs">{c.horas_corridas}</td>
                        <td className="px-3 py-2 text-right text-xs font-semibold">
                          {c.horas_uteis}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <p className="flex items-center gap-1 font-semibold">
                  <Info className="h-3.5 w-3.5" /> Fórmula, fonte e limites
                </p>
                <p className="mt-1">
                  <strong>Fórmula:</strong> horas úteis entre <code>propostas.created</code> e{' '}
                  <code>envios.enviado_em</code> da proposta enviada — segunda a sexta, 9h às 18h,
                  fuso de Brasília.
                </p>
                <p>
                  <strong>Fonte:</strong> coleções <code>propostas</code> e <code>envios</code>,
                  ligadas por <code>documento_id</code>.
                </p>
                <p>
                  <strong>Limite declarado:</strong> feriado não é descontado — o sistema não tem
                  calendário de feriados, então um envio em semana com feriado aparece com tempo
                  maior que o real.
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ---------- TEMPO 1 ---------- */}
      <Card className="border-2 border-slate-300">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calculator className="h-4 w-4" />
            Tempo 1 — do registro do pedido até a proposta criada
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Este é o nome correto do número:{' '}
            <strong>o sistema não guarda o momento em que o cliente foi atendido</strong>. O relógio
            começa quando o pedido foi registrado, e é isso que a tela declara — chamar de "tempo de
            atendimento" daria ao número um nome que ele não tem.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {casosT1.length === 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-semibold">Não calculável no momento</p>
              <p className="mt-1">
                Falta um pedido real com proposta criada. Sem os dois marcos, não há intervalo.
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="px-3 py-2 text-left font-medium">Pedido</th>
                      <th className="px-3 py-2 text-left font-medium">Proposta</th>
                      <th className="px-3 py-2 text-left font-medium">Pedido registrado</th>
                      <th className="px-3 py-2 text-left font-medium">Proposta criada</th>
                      <th className="px-3 py-2 text-right font-medium">Dias corridos</th>
                      <th className="px-3 py-2 text-right font-medium">Horas úteis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {casosT1.map((c) => (
                      <tr key={c.proposta_id} className="border-t">
                        <td className="px-3 py-2 font-mono text-xs">{c.pedido_id}</td>
                        <td className="px-3 py-2 font-mono text-xs">{c.proposta_id}</td>
                        <td className="px-3 py-2 text-xs">{fmtDataHora(c.registro_em)}</td>
                        <td className="px-3 py-2 text-xs">{fmtDataHora(c.proposta_em)}</td>
                        <td className="px-3 py-2 text-right text-xs font-semibold">{c.dias}</td>
                        <td className="px-3 py-2 text-right text-xs">
                          {c.horas.toLocaleString('pt-BR')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="flex items-center gap-1 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> O que este número NÃO é
                </p>
                <p className="mt-1">
                  Não é o tempo de atendimento. Ele começa no <strong>registro do pedido</strong>.
                  Se o vendedor registra o pedido dias depois de falar com o cliente, este número
                  sai
                  <strong> menor</strong> que a realidade — e não há como corrigir sem uma marca de
                  atendimento no sistema.
                </p>
                <p className="mt-1">
                  <strong>Fórmula:</strong> horas úteis entre <code>pedidos.created</code> e{' '}
                  <code>propostas.created</code> da proposta viva do pedido. Fonte: coleções{' '}
                  <code>pedidos</code> e <code>propostas</code>.
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ---------- LACUNAS ---------- */}
      <Card className="border-2 border-slate-300">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="h-4 w-4" />
            Não calculável hoje — e por quê
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Ausência de dado aparece como ausência. Zero é um valor; aqui não há valor nenhum.
          </p>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/50">
                  <th className="px-3 py-2 text-left font-medium">Indicador</th>
                  <th className="px-3 py-2 text-left font-medium">Por que não sai número</th>
                  <th className="px-3 py-2 text-left font-medium">O que falta</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">Conversão</td>
                  <td className="px-3 py-2 text-xs">
                    {encerradosReais.length === 0
                      ? 'Nenhum pedido real encerrado — os fechamentos existentes são de demonstração.'
                      : `${encerradosReais.length} pedido(s) real(is) encerrado(s): base pequena demais para percentual.`}
                  </td>
                  <td className="px-3 py-2 text-xs">pedido real encerrado com aceite registrado</td>
                </tr>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">Acurácia (D1)</td>
                  <td className="px-3 py-2 text-xs">
                    Compara 5 campos entre a proposta e o que o cliente aceitou; nenhum pedido real
                    tem essa comparação registrada.
                  </td>
                  <td className="px-3 py-2 text-xs">conferência campo a campo em pedido real</td>
                </tr>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">Retrabalho (revisões)</td>
                  <td className="px-3 py-2 text-xs">
                    {casosT1.length === 0
                      ? 'Sem proposta real para contar revisões.'
                      : 'O evento existe (revisar_proposta); abaixo, por proposta.'}
                  </td>
                  <td className="px-3 py-2 text-xs">—</td>
                </tr>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">SLA de follow-up</td>
                  <td className="px-3 py-2 text-xs">
                    Existe próxima ação com prazo, mas com 1 caso real não há série para média ou
                    cumprimento.
                  </td>
                  <td className="px-3 py-2 text-xs">várias próximas ações reais concluídas</td>
                </tr>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">Perdas e motivos</td>
                  <td className="px-3 py-2 text-xs">
                    Não existe registro de perda com motivo em pedido real.
                  </td>
                  <td className="px-3 py-2 text-xs">registro de motivo quando o cliente recusa</td>
                </tr>
                <tr className="border-t">
                  <td className="px-3 py-2 font-medium">Tempo de atendimento</td>
                  <td className="px-3 py-2 text-xs">
                    O sistema não guarda o momento do atendimento. O tempo 1 acima é
                    registro→proposta, e está nomeado assim de propósito.
                  </td>
                  <td className="px-3 py-2 text-xs">
                    marca de atendimento (decisão do Fábio em 08/12: não criar)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        T-F5-05 · lê pelas coleções <code>pedidos</code>, <code>propostas</code>,{' '}
        <code>envios</code> e <code>fechamentos</code>, com a permissão do servidor. A tela não
        grava nada.
      </p>
    </div>
  )
}
