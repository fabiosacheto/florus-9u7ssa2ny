/* T-F1-010/T-F1-011 — Relatório de Baseline (SPEC-1-004, CA-1-018/019/020/021/022).
   Acesso: gestor/admin (a auditoria tem RLS de gestor/admin; vendedor não deveria chegar aqui).
   Cada número exibe fórmula, fonte, período, cobertura e confiança (CA-1-020).
   Métricas sem evento/fórmula aparecem como BLOQUEADAS — nunca como meta inventada (CA-1-022).
   Seção "Qualidade dos dados" (T-F1-011): duplicados, timestamps inválidos, fuso divergente,
   eventos contraditórios e dado pessoal são contados e nunca interpolados (CA-1-021/023).
   Falha de leitura da auditoria é EXIBIDA, não mascarada (padrão UsuariosAcessos).

   T-F5-05 (08/12/2026) — CORREÇÃO DA BASE: o relatório nasceu na Fase 1 e contava todo pedido sem
   `substituido_por`. Com as demonstrações das fases 4 e 5, passou a somar 145 pedidos onde só 2 são
   reais (133 arquivados, 109 de ensaio). Dado sintético não entra em resultado real (SPEC-5-001). */

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { Printer } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'
import {
  amostraAnonima,
  calcularBaseline,
  FORMULA_ACURACIA,
  META_TEMPO_PROPOSTA,
  DICIONARIO_EVENTOS,
  fmtDataHora,
  resolverJanela,
  varreduraExposicao,
  type EventoAuditoria,
  type Janela,
  type PedidoBaseline,
  type PresetPeriodo,
  type ResultadoBaseline,
} from '@/lib/baseline'

/** T-F1-012: versão do relatório — incrementa a cada mudança de estrutura/fórmula. */
const VERSAO_RELATORIO = 'v1.2'

const PRESETS: { valor: PresetPeriodo; rotulo: string }[] = [
  { valor: 'mes_corrente', rotulo: 'Mês corrente' },
  { valor: 'mes_especifico', rotulo: 'Mês específico…' },
  { valor: 'ultimos_30', rotulo: 'Últimos 30 dias' },
  { valor: 'ultimos_12m', rotulo: 'Últimos 12 meses' },
  { valor: 'ano_corrente', rotulo: 'Ano corrente' },
  { valor: 'ano_passado', rotulo: 'Ano passado' },
  { valor: 'personalizado', rotulo: 'Período personalizado…' },
]

const ROTULO_STATUS: Record<string, 'default' | 'outline' | 'secondary' | 'destructive'> = {
  Instrumentado: 'default',
  'Não instrumentado': 'outline',
}

export default function RelatorioBaseline({ onVoltar }: { onVoltar: () => void }) {
  // T-F5-05: quantos pedidos entraram na conta e quantos ficaram fora — a cobertura é dita na tela.
  const [baseInfo, setBaseInfo] = useState<{ lidos: number; reais: number; fora: number } | null>(
    null,
  )
  const [preset, setPreset] = useState<PresetPeriodo>('ultimos_12m')
  const [mesRef, setMesRef] = useState(() => {
    const h = new Date()
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`
  })
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [pedidos, setPedidos] = useState<(PedidoBaseline & { id: string })[]>([])
  const [eventos, setEventos] = useState<EventoAuditoria[]>([])
  const [erroAuditoria, setErroAuditoria] = useState(false)
  const [carregando, setCarregando] = useState(true)

  async function carregar() {
    setCarregando(true)
    try {
      const ps = await pb.collection('pedidos').getFullList<PedidoBaseline & { id: string }>({
        sort: '-created',
        fields:
          'pedido_id,estado,created,updated,substituido_por,versao,prioridade,responsavel_nome,data_sla,arquivado',
      })
      // T-F5-05 — BASE LIMPA. Este relatório nasceu na Fase 1 e contava TODO pedido sem
      // `substituido_por`: hoje são 145 registros, dos quais 133 arquivados e 109 de ensaio.
      // Só 2 pedidos são reais. Dado sintético não entra em resultado real (SPEC-5-001):
      // saem o arquivado, o substituído e o prefixo de demonstração.
      const PREFIXOS_ENSAIO = ['CICLO', 'PROVA', 'TESTE', 'T50', 'CP-F', 'DEMO', 'LIMPEZA']
      const ehEnsaio = (id: string) => {
        const p = String(id || '').toUpperCase()
        return PREFIXOS_ENSAIO.some((pre) => p.indexOf(pre) === 0)
      }
      // São TRÊS condições, não duas: eu havia esquecido `substituido_por` e a base saiu com 16
      // em vez de 2 — a mesma lição da T-F5-03 (filtro declarado e não aplicado).
      const reais = ps.filter(
        (p) =>
          !(p as PedidoBaseline & { arquivado?: boolean }).arquivado &&
          !p.substituido_por &&
          !ehEnsaio(p.pedido_id),
      )
      setBaseInfo({ lidos: ps.length, reais: reais.length, fora: ps.length - reais.length })
      setPedidos(reais)
      try {
        const evs = await pb
          .collection('auditoria')
          .getFullList<EventoAuditoria>({ sort: '-created' })
        setEventos(evs)
        setErroAuditoria(false)
      } catch {
        setEventos([])
        setErroAuditoria(true)
      }
    } catch {
      toast({
        title: 'Erro ao carregar dados do relatório',
        description: 'Verifique sua permissão (gestor ou admin).',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    if (!podeVerTudo()) {
      onVoltar()
      return
    }
    carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const janela: Janela = useMemo(
    () => resolverJanela(preset, { mesRef, de, ate }),
    [preset, mesRef, de, ate],
  )

  const resultado: ResultadoBaseline | null = useMemo(() => {
    if (pedidos.length === 0 && eventos.length === 0) return null
    return calcularBaseline(pedidos, eventos, janela)
  }, [pedidos, eventos, janela])

  const varredura = useMemo(() => {
    if (!resultado) return { limpo: true, achados: [] as { rotulo: string; padrao: string }[] }
    const itens: { rotulo: string; valor: string }[] = []
    for (const l of resultado.linhas) {
      itens.push({ rotulo: l.nome + ' (valor)', valor: l.valor })
      itens.push({ rotulo: l.nome + ' (fórmula)', valor: l.formula })
      itens.push({ rotulo: l.nome + ' (cobertura)', valor: l.cobertura })
    }
    for (const b of resultado.bloqueadas) {
      itens.push({ rotulo: b.metrica + ' (motivo)', valor: b.motivo })
    }
    return varreduraExposicao(itens)
  }, [resultado])

  const q = resultado?.qualidade
  const amostras = useMemo(
    () =>
      pedidos
        .filter((p) => !p.substituido_por)
        .slice(0, 5)
        .map(amostraAnonima),
    [pedidos],
  )
  const semProblema =
    !!q &&
    q.duplicados === 0 &&
    q.timestamp_invalido === 0 &&
    q.timezone_divergente === 0 &&
    q.contraditorios === 0 &&
    q.dado_pessoal === 0

  return (
    <div className="container mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold">Relatório de Baseline</h1>
          <p className="text-sm text-muted-foreground">
            {VERSAO_RELATORIO} · cada número com fórmula, fonte, período, cobertura e confiança
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            Imprimir / Salvar PDF
          </Button>
          <Button variant="outline" onClick={onVoltar}>
            Voltar
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Relatório de Baseline — Fase 1</CardTitle>
        </CardHeader>
        <CardContent className="space-y-8">
          <section className="space-y-3 print:hidden">
            <h3 className="text-base font-semibold border-b pb-1">Período</h3>
            {baseInfo && (
              <p className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs">
                <strong>Base do cálculo:</strong> {baseInfo.reais} pedido(s) real(is) —{' '}
                {baseInfo.fora} fora da conta ({baseInfo.lidos} lidos no sistema; saem arquivados,
                substituídos e de demonstração). Dado de demonstração nunca entra em resultado real.
              </p>
            )}
            <div className="flex flex-wrap gap-3 items-end">
              <div className="space-y-1 w-[220px]">
                <Label>Tipo de período</Label>
                <Select value={preset} onValueChange={(v) => setPreset(v as PresetPeriodo)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRESETS.map((p) => (
                      <SelectItem key={p.valor} value={p.valor}>
                        {p.rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {preset === 'mes_especifico' && (
                <div className="space-y-1">
                  <Label>Mês</Label>
                  <Input type="month" value={mesRef} onChange={(e) => setMesRef(e.target.value)} />
                </div>
              )}
              {preset === 'personalizado' && (
                <>
                  <div className="space-y-1">
                    <Label>De</Label>
                    <Input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label>Até</Label>
                    <Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
                  </div>
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Janela aplicada: {fmtDataHora(janela.inicio)} até {fmtDataHora(janela.fim)} (
              {janela.rotulo})
            </p>
          </section>

          {erroAuditoria && (
            <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-semibold">A auditoria não pôde ser lida</p>
              <p className="mt-1">
                As métricas que dependem de evento ficam ausentes de propósito. Nada foi estimado.
                Confirme o papel gestor/admin e recarregue.
              </p>
            </section>
          )}

          {resultado && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Pedidos no período</p>
                  <p className="text-lg font-semibold">{pedidos.length}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Eventos lidos</p>
                  <p className="text-lg font-semibold">{q ? q.total_eventos : 0}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Eventos com problema</p>
                  <p className="text-lg font-semibold">
                    {q
                      ? q.duplicados +
                        q.timestamp_invalido +
                        q.timezone_divergente +
                        q.contraditorios
                      : 0}
                  </p>
                </div>
              </div>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">Métricas do período</h3>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">Métrica</th>
                        <th className="text-left px-3 py-2 font-medium">Valor</th>
                        <th className="text-left px-3 py-2 font-medium">Fórmula</th>
                        <th className="text-left px-3 py-2 font-medium">Fonte</th>
                        <th className="text-left px-3 py-2 font-medium">Cobertura</th>
                        <th className="text-left px-3 py-2 font-medium">Confiança</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.linhas.map((l) => (
                        <tr key={l.id} className="border-t align-top">
                          <td className="px-3 py-2 font-medium">
                            {l.nome}
                            {l.nota && (
                              <p className="mt-1 text-xs font-normal text-muted-foreground">
                                {l.nota}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2">{l.calculavel ? l.valor : '—'}</td>
                          <td className="px-3 py-2 text-xs">{l.formula}</td>
                          <td className="px-3 py-2 text-xs">{l.fonte}</td>
                          <td className="px-3 py-2 text-xs">{l.cobertura}</td>
                          <td className="px-3 py-2">
                            <Badge variant={l.confianca === 'alta' ? 'default' : 'outline'}>
                              {l.confianca}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">
                  Meta e fórmula de acurácia (decisões D1/D2 do champion)
                </h3>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">Decisão</th>
                        <th className="text-left px-3 py-2 font-medium">Definição</th>
                        <th className="text-left px-3 py-2 font-medium">Fonte</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t align-top">
                        <td className="px-3 py-2 font-medium">Meta de tempo (D2)</td>
                        <td className="px-3 py-2">
                          {META_TEMPO_PROPOSTA.meta_horas_uteis} h úteis ±
                          {Math.round(META_TEMPO_PROPOSTA.tolerancia * 100)}% — linha de comparação,
                          nunca substitui o medido
                        </td>
                        <td className="px-3 py-2 text-xs">{META_TEMPO_PROPOSTA.fonte}</td>
                      </tr>
                      <tr className="border-t align-top">
                        <td className="px-3 py-2 font-medium">Fórmula de acurácia (D1)</td>
                        <td className="px-3 py-2">
                          exata = {FORMULA_ACURACIA.proposta_exata} · acurácia ={' '}
                          {FORMULA_ACURACIA.acuracia}
                        </td>
                        <td className="px-3 py-2 text-xs">{FORMULA_ACURACIA.fonte}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">
                  Métricas bloqueadas (CA-1-022)
                </h3>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">Métrica</th>
                        <th className="text-left px-3 py-2 font-medium">Por que está bloqueada</th>
                        <th className="text-left px-3 py-2 font-medium">O que falta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.bloqueadas.map((b, i) => (
                        <tr key={i} className="border-t align-top">
                          <td className="px-3 py-2 font-medium">{b.metrica}</td>
                          <td className="px-3 py-2 text-xs">{b.motivo}</td>
                          <td className="px-3 py-2 text-xs">{b.falta}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">
                  Qualidade dos dados (CA-1-021)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Eventos com problema são excluídos do cálculo e contados aqui — nunca interpolados
                  nem publicados como fato. O valor de um evento com dado pessoal nunca é exibido
                  (CA-1-023).
                </p>
                {erroAuditoria ? (
                  <p className="text-sm text-destructive">
                    Qualidade não verificável — a auditoria não pôde ser lida.
                  </p>
                ) : semProblema ? (
                  <p className="text-sm text-green-700">
                    Nenhuma inconsistência nos {q?.total_eventos || 0} eventos lidos: sem
                    duplicidade, sem timestamp inválido, sem divergência de fuso, sem evento
                    contraditório e sem dado pessoal exposto.
                  </p>
                ) : (
                  <div className="border rounded-lg overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-muted/50">
                          <th className="text-left px-3 py-2 font-medium">Verificação</th>
                          <th className="text-left px-3 py-2 font-medium">Eventos afetados</th>
                          <th className="text-left px-3 py-2 font-medium">Tratamento</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!!q && q.duplicados > 0 && (
                          <tr className="border-t">
                            <td className="px-3 py-2 font-medium">
                              Evento duplicado (mesmo event_id)
                            </td>
                            <td className="px-3 py-2">{q.duplicados}</td>
                            <td className="px-3 py-2 text-xs">
                              Conta uma única vez; a repetição não soma (idempotência).
                            </td>
                          </tr>
                        )}
                        {!!q && q.timestamp_invalido > 0 && (
                          <tr className="border-t">
                            <td className="px-3 py-2 font-medium">Timestamp inválido</td>
                            <td className="px-3 py-2">{q.timestamp_invalido}</td>
                            <td className="px-3 py-2 text-xs">
                              Data impossível ou fora do formato — evento excluído do cálculo, não
                              interpolado (RN-1.017).
                            </td>
                          </tr>
                        )}
                        {!!q && q.timezone_divergente > 0 && (
                          <tr className="border-t">
                            <td className="px-3 py-2 font-medium">Fuso divergente</td>
                            <td className="px-3 py-2">{q.timezone_divergente}</td>
                            <td className="px-3 py-2 text-xs">
                              Timestamp sem fuso interpretado como Brasília e sinalizado.
                            </td>
                          </tr>
                        )}
                        {!!q && q.contraditorios > 0 && (
                          <tr className="border-t">
                            <td className="px-3 py-2 font-medium">Evento contraditório</td>
                            <td className="px-3 py-2">{q.contraditorios}</td>
                            <td className="px-3 py-2 text-xs">
                              Excluído do cálculo; tempo negativo jamais é publicado.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">
                  Amostras anonimizadas e rastreabilidade (CA-1-023)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Cada número do relatório pode ser rastreado até a fonte pelo número do pedido
                  (consulta na Lista de Pedidos/auditoria). As amostras NÃO carregam nome, celular,
                  e-mail ou CNPJ — proteção estrutural de campos, não mascaramento. Varredura
                  automatizada por e-mail/telefone/CPF:{' '}
                  {varredura.limpo
                    ? 'nenhum padrão de dado pessoal encontrado nos campos exibidos.'
                    : `ATENÇÃO — padrões encontrados: ${varredura.achados
                        .map((a) => `${a.padrao} em ${a.rotulo}`)
                        .join(', ')}.`}
                </p>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">Pedido (rastreável)</th>
                        <th className="text-left px-3 py-2 font-medium">Estado</th>
                        <th className="text-left px-3 py-2 font-medium">Criado em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {amostras.map((a) => (
                        <tr key={a.pedido_id} className="border-t">
                          <td className="px-3 py-2 font-mono text-xs">{a.pedido_id}</td>
                          <td className="px-3 py-2 text-xs">{a.estado}</td>
                          <td className="px-3 py-2 text-xs">{a.criado_em}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-base font-semibold border-b pb-1">
                  Dicionário de eventos v1 (CA-1-018)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Documento completo e versionado em{' '}
                  <code>04_fase-atual/dicionario-eventos-v1.md</code> (repositório). Resumo exibido
                  abaixo.
                </p>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left px-3 py-2 font-medium">Evento</th>
                        <th className="text-left px-3 py-2 font-medium">Fonte</th>
                        <th className="text-left px-3 py-2 font-medium">Campos</th>
                        <th className="text-left px-3 py-2 font-medium">Status</th>
                        <th className="text-left px-3 py-2 font-medium">Uso na métrica</th>
                      </tr>
                    </thead>
                    <tbody>
                      {DICIONARIO_EVENTOS.map((ev, i) => (
                        <tr key={i} className="border-t align-top">
                          <td className="px-3 py-2 font-mono text-xs">{ev.evento}</td>
                          <td className="px-3 py-2 text-xs">{ev.fonte}</td>
                          <td className="px-3 py-2 text-xs">{ev.campos}</td>
                          <td className="px-3 py-2">
                            <Badge variant={ROTULO_STATUS[ev.status] || 'outline'}>
                              {ev.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-xs">{ev.uso}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {carregando && (
            <p className="text-sm text-muted-foreground">Lendo as fontes do período…</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
