/* T-F1-010/T-F1-011 — Relatório de Baseline (SPEC-1-004, CA-1-018/019/020/021/022).
   Acesso: gestor/admin (a auditoria tem RLS de gestor/admin; vendedor não deveria chegar aqui).
   Cada número exibe fórmula, fonte, período, cobertura e confiança (CA-1-020).
   Métricas sem evento/fórmula aparecem como BLOQUEADAS — nunca como meta inventada (CA-1-022).
   Seção "Qualidade dos dados" (T-F1-011): duplicados, timestamps inválidos, fuso divergente,
   eventos contraditórios e dado pessoal são contados e nunca interpolados (CA-1-021/023).
   Falha de leitura da auditoria é EXIBIDA, não mascarada (padrão UsuariosAcessos). */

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
const VERSAO_RELATORIO = 'v1.1'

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
  const [carregando, setCarregando] = useState(true)
  const [erroAuditoria, setErroAuditoria] = useState(false)
  const [pedidos, setPedidos] = useState<PedidoBaseline[]>([])
  const [eventos, setEventos] = useState<EventoAuditoria[]>([])
  const [preset, setPreset] = useState<PresetPeriodo>('mes_corrente')
  const [mes, setMes] = useState('') // "2026-09"
  const [ini, setIni] = useState('') // "2026-09-01"
  const [fim, setFim] = useState('') // "2026-09-30"
  const [agora, setAgora] = useState(new Date())

  async function carregar() {
    setCarregando(true)
    try {
      const ps = await pb.collection('pedidos').getFullList<PedidoBaseline & { id: string }>({
        sort: '-created',
        fields:
          'pedido_id,estado,created,updated,substituido_por,versao,prioridade,responsavel_nome,data_sla',
      })
      setPedidos(ps)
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
    carregar()
  }, [])

  const janela: Janela = useMemo(
    () => resolverJanela(preset, { mes, ini, fim }, agora),
    [preset, mes, ini, fim, agora],
  )

  const bruto: ResultadoBaseline = useMemo(
    () => calcularBaseline(pedidos, eventos, janela, agora),
    [pedidos, eventos, janela, agora],
  )

  // T-F1-012 (CA-1-023): varredura de exposição sobre os campos que o relatório carrega
  // (mesma lista do fields da consulta) + amostras anonimizadas dos vigentes.
  // ANTES do return condicional (regra de hooks — v0.0.88 falhou o lint por isso).
  const varredura = useMemo(
    () =>
      varreduraExposicao([
        ...pedidos.slice(0, 20).flatMap((p) => [
          { rotulo: `pedido ${p.pedido_id} · estado`, valor: p.estado },
          { rotulo: `pedido ${p.pedido_id} · responsável`, valor: p.responsavel_nome || '' },
        ]),
        ...eventos.slice(0, 50).flatMap((e) => [
          { rotulo: `evento ${e.event_id || ''} · antes`, valor: e.antes || '' },
          { rotulo: `evento ${e.event_id || ''} · depois`, valor: e.depois || '' },
        ]),
      ]),
    [pedidos, eventos],
  )
  const amostras = useMemo(
    () =>
      pedidos
        .filter((p) => !p.substituido_por)
        .slice(0, 8)
        .map(amostraAnonima),
    [pedidos],
  )

  // Se a auditoria não pôde ser lida, métricas que dependem dela NÃO são exibidas como
  // válidas (CA-1-020: número sem fonte não vira fato).
  const resultado: ResultadoBaseline = useMemo(() => {
    if (!erroAuditoria) return bruto
    const afetadas = [
      'tempo_pronto',
      'redistribuicoes',
      'escalonamentos',
      'negativas',
      'cobertura_criar',
    ]
    return {
      ...bruto,
      linhas: bruto.linhas.map((l) =>
        afetadas.includes(l.id)
          ? {
              ...l,
              valor: 'Não calculável',
              calculavel: false,
              cobertura: 'auditoria não pôde ser lida — confirme papel gestor/admin',
              confianca: 'baixa' as const,
            }
          : l,
      ),
    }
  }, [bruto, erroAuditoria])

  if (!podeVerTudo()) {
    return (
      <Card className="w-full max-w-5xl mx-auto">
        <CardHeader>
          <CardTitle>Relatório de Baseline</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">
            Acesso restrito a gestor e admin. Se você deveria ver este relatório, peça ao
            administrador para confirmar seu papel.
          </p>
          <Button variant="ghost" onClick={onVoltar} className="mt-3">
            Voltar
          </Button>
        </CardContent>
      </Card>
    )
  }

  const q = resultado.qualidade
  const semProblema =
    q.duplicados === 0 &&
    q.timestamp_invalido === 0 &&
    q.timezone_divergente === 0 &&
    q.contraditorios === 0 &&
    q.dado_pessoal === 0

  return (
    <Card className="w-full max-w-6xl mx-auto print:border-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Relatório de Baseline — Fase 1</CardTitle>
          <div className="flex items-center gap-2 print:hidden">
            <Button variant="ghost" onClick={onVoltar}>
              Voltar
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-1" />
              Imprimir / PDF
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Relatório {VERSAO_RELATORIO} · gerado em {fmtDataHora(resultado.geradoEm)} · fuso de
          Brasília · dicionário de eventos v1 · aceite do gestor/consultor ao final (T-F1-012).
        </p>
        <p className="text-xs text-muted-foreground">
          Cada número carrega fórmula, fonte, período, cobertura e confiança (CA-1-020). Métricas
          sem evento ou sem fórmula aprovada aparecem como bloqueadas — nunca como meta inventada
          (CA-1-022, RN-1.018/1.019).
        </p>
      </CardHeader>

      <CardContent className="space-y-8">
        {/* Seletor de período */}
        <section className="space-y-3 print:hidden">
          <h3 className="text-base font-semibold border-b pb-1">Período</h3>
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
                <Input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
              </div>
            )}
            {preset === 'personalizado' && (
              <>
                <div className="space-y-1">
                  <Label>De</Label>
                  <Input type="date" value={ini} onChange={(e) => setIni(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Até</Label>
                  <Input type="date" value={fim} onChange={(e) => setFim(e.target.value)} />
                </div>
              </>
            )}
            <Button variant="secondary" onClick={() => setAgora(new Date())}>
              Atualizar
            </Button>
          </div>
          {erroAuditoria && (
            <p className="text-sm text-destructive">
              Não foi possível carregar a auditoria (sem permissão ou indisponível). As métricas que
              dependem dela aparecem como não calculáveis — não use este relatório para decidir sem
              a fonte visível.
            </p>
          )}
        </section>

        {carregando ? (
          <p className="text-sm text-muted-foreground">Carregando...</p>
        ) : (
          <>
            {/* Cabeçalho do relatório (versão impressa também) */}
            <section className="space-y-1">
              <p className="text-sm font-medium">{resultado.janela.rotulo}</p>
              <p className="text-xs text-muted-foreground">
                Relatório gerado em {fmtDataHora(resultado.geradoEm)} · fuso de Brasília ·
                dicionário de eventos v1 · fonte: coleções pedidos e auditoria (eventos de auditoria
                existem desde 24/09/2026)
              </p>
              {resultado.duplicatasLegadas.length > 0 && (
                <p className="text-xs text-amber-700">
                  Duplicata(s) legada(s) detectada(s) e contada(s) uma única vez (updated mais
                  recente):{' '}
                  {resultado.duplicatasLegadas
                    .map((d) => `${d.pedido_id} (${d.registros} registros)`)
                    .join(', ')}
                  . Nenhuma correção silenciosa foi feita nos dados de origem (RN-1.017).
                </p>
              )}
            </section>

            {/* Qualidade dos dados (T-F1-011, CA-1-021) */}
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
                  Nenhuma inconsistência nos {q.total_eventos} eventos lidos: sem duplicidade, sem
                  timestamp inválido, sem divergência de fuso, sem evento contraditório e sem dado
                  pessoal exposto.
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
                      {q.duplicados > 0 && (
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
                      {q.timestamp_invalido > 0 && (
                        <tr className="border-t">
                          <td className="px-3 py-2 font-medium">Timestamp inválido</td>
                          <td className="px-3 py-2">{q.timestamp_invalido}</td>
                          <td className="px-3 py-2 text-xs">
                            Data impossível ou fora do formato — evento excluído do cálculo, não
                            interpolado (RN-1.017).
                          </td>
                        </tr>
                      )}
                      {q.timezone_divergente > 0 && (
                        <tr className="border-t">
                          <td className="px-3 py-2 font-medium">Timestamp sem fuso declarado</td>
                          <td className="px-3 py-2">{q.timezone_divergente}</td>
                          <td className="px-3 py-2 text-xs">
                            Interpretado como horário de Brasília (UTC-3), independentemente do fuso
                            do navegador.
                          </td>
                        </tr>
                      )}
                      {q.contraditorios > 0 && (
                        <tr className="border-t">
                          <td className="px-3 py-2 font-medium">Evento contraditório</td>
                          <td className="px-3 py-2">{q.contraditorios}</td>
                          <td className="px-3 py-2 text-xs">
                            Ex.: estado→pronto antes do pedido existir — excluído do cálculo; tempo
                            negativo jamais é publicado.
                          </td>
                        </tr>
                      )}
                      {q.dado_pessoal > 0 && (
                        <tr className="border-t">
                          <td className="px-3 py-2 font-medium">Dado pessoal em valor de evento</td>
                          <td className="px-3 py-2">{q.dado_pessoal}</td>
                          <td className="px-3 py-2 text-xs">
                            Sinalizado; o valor não é exibido neste relatório (CA-1-023).
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Métricas do período */}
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
                        <td className="px-3 py-2 font-medium">{l.nome}</td>
                        <td className="px-3 py-2">
                          {l.valor}
                          {l.nota && (
                            <span className="block text-xs text-muted-foreground mt-1 max-w-[220px]">
                              {l.nota}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs max-w-[260px]">{l.formula}</td>
                        <td className="px-3 py-2 text-xs">{l.fonte}</td>
                        <td className="px-3 py-2 text-xs max-w-[220px]">{l.cobertura}</td>
                        <td className="px-3 py-2">
                          <Badge
                            variant={
                              l.confianca === 'alta'
                                ? 'default'
                                : l.confianca === 'média'
                                  ? 'secondary'
                                  : 'outline'
                            }
                          >
                            {l.confianca}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {resultado.porEstado.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Distribuição por estado dos pedidos vigentes do período:{' '}
                  {resultado.porEstado.map((e) => `${e.estado}: ${e.n}`).join(' · ')}
                </p>
              )}
            </section>

            {/* D1/D2 — meta e fórmula de acurácia aprovadas pelo champion (02/10/2026).
                Linha de COMPARAÇÃO (RN-1.018/1.019): nunca substitui o valor medido;
                o par tempo→proposta segue bloqueado até existir o evento proposta_enviada. */}
            <section className="space-y-3">
              <h3 className="text-base font-semibold border-b pb-1">
                Meta e fórmula de acurácia (decisões D1/D2 do champion)
              </h3>
              <p className="text-xs text-muted-foreground">
                Aprovadas em 02/10/2026 (handoff Fase 1). Entram como linha de comparação — nunca
                substituem o valor medido (RN-1.018/1.019). O par tempo→proposta segue bloqueado
                acima até existir o evento <code>proposta_enviada</code> (fase de proposta no
                sistema).
              </p>
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="text-left px-3 py-2 font-medium">Definição</th>
                      <th className="text-left px-3 py-2 font-medium">Valor aprovado</th>
                      <th className="text-left px-3 py-2 font-medium">Fonte / vigência</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t">
                      <td className="px-3 py-2 font-medium">Meta — tempo oportunidade→proposta</td>
                      <td className="px-3 py-2">
                        {META_TEMPO_PROPOSTA.meta_horas_uteis}h úteis · tolerância ±
                        {META_TEMPO_PROPOSTA.tolerancia * 100}%
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {META_TEMPO_PROPOSTA.fonte} · definida em {META_TEMPO_PROPOSTA.definida_em}{' '}
                        · revisão após 1 mês de dados reais
                      </td>
                    </tr>
                    <tr className="border-t">
                      <td className="px-3 py-2 font-medium">Fórmula de acurácia (D1)</td>
                      <td className="px-3 py-2">
                        Erro por campo: {FORMULA_ACURACIA.campos_comparados.join(', ')} · proposta
                        exata = {FORMULA_ACURACIA.proposta_exata} · acurácia ={' '}
                        {FORMULA_ACURACIA.acuracia}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {FORMULA_ACURACIA.fonte} · definida em {FORMULA_ACURACIA.definida_em}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* Métricas bloqueadas */}
            <section className="space-y-3">
              <h3 className="text-base font-semibold border-b pb-1">
                Métricas bloqueadas (CA-1-022)
              </h3>
              <p className="text-xs text-muted-foreground">
                Bloqueadas por falta de evento ou de fórmula aprovada — declaradas aqui, sem
                interpolação e sem estimativa de ata/vídeo como baseline (RN-1.017/1.019).
              </p>
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="text-left px-3 py-2 font-medium">Métrica</th>
                      <th className="text-left px-3 py-2 font-medium">Motivo do bloqueio</th>
                      <th className="text-left px-3 py-2 font-medium">O que falta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultado.bloqueadas.map((b, i) => (
                      <tr key={i} className="border-t">
                        <td className="px-3 py-2 font-medium">{b.metrica}</td>
                        <td className="px-3 py-2 text-xs">{b.motivo}</td>
                        <td className="px-3 py-2 text-xs">{b.falta}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Amostras anonimizadas + varredura de exposição (T-F1-012, CA-1-023) */}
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

            {/* Aceite do gestor/consultor (T-F1-012) */}
            <section className="space-y-3">
              <h3 className="text-base font-semibold border-b pb-1">
                Aceite do gestor/consultor (T-F1-012)
              </h3>
              <p className="text-xs text-muted-foreground">
                O aceite (ou o bloqueio documentado) desta versão do relatório fica registrado na
                entrega <code>05_entregas/T-F1-012</code> do repositório — com data, versão (
                {VERSAO_RELATORIO}) e responsável. O relatório em si é somente leitura: não registra
                aceite por tela, para que a aprovação fique versionada com o handoff.
              </p>
              <p className="text-xs text-muted-foreground">
                Pendências de definição que bloqueiam o baseline válido (RN-1.018): fórmula de
                acurácia, meta/tolerância e período comparável aprovado — decisão do gestor na hora
                do relatório, entrando depois como linha de comparação.
              </p>
            </section>

            {/* Dicionário de eventos */}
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
                      <tr key={i} className="border-t">
                        <td className="px-3 py-2 font-mono text-xs">{ev.evento}</td>
                        <td className="px-3 py-2 text-xs">{ev.fonte}</td>
                        <td className="px-3 py-2 text-xs max-w-[220px]">{ev.campos}</td>
                        <td className="px-3 py-2">
                          <Badge variant={ROTULO_STATUS[ev.status] || 'outline'}>{ev.status}</Badge>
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
      </CardContent>
    </Card>
  )
}
