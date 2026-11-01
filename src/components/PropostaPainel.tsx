/* T-F3-003 — Painel da proposta no Detalhe do Pedido (SPEC-3-002, onda 3).
   Fluxo do vendedor: abre o pedido → "Montar proposta" (blocos aprovados + tabela de
   produtos com preço vigente + investimento com componentes) → confere → marca como
   revisada. A proposta nasce RASCUNHO e nunca envia antes da revisão (RN-3.005/CA-3-008);
   o envio com registro é a SPEC-3-004.
   Condições de pagamento: padrão 80% no aceite / 20% no término (decisão do champion
   29/10/2026). Fora do padrão, a proposta fica "aguardando aprovação de gestor" — e o
   próprio vendedor não aprova (separação de funções).
   Pendências sempre nomeadas, com dono e o que bloqueia (CA-3-010). */
import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CheckCircle2, FileText, Loader2, Printer, ShieldCheck } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import { papelAtual, podeVerTudo } from '@/lib/papeis'
import {
  CONDICOES_PADRAO,
  ROTULO_ESTADO,
  corDoCondicoes,
  corDoEstado,
  fmtBRL,
  fmtData,
  parseJson,
  pendenciaLegivel,
  type AmostraProposta,
  type CondicoesProposta,
  type LinhaProposta,
  type PendenciaProposta,
  type Proposta,
} from '@/lib/propostas'
import PropostaDocumento from './PropostaDocumento'

/** Erro do PocketBase vem estruturado: a mensagem útil está em data.<campo>.message. */
function mensagemDoErro(err: unknown): string {
  if (err instanceof ClientResponseError) {
    const dados = err.response as {
      message?: string
      data?: Record<string, { message?: string }>
    }
    if (dados?.data) {
      const primeiro = Object.values(dados.data)[0]
      if (primeiro?.message) return primeiro.message
    }
    if (dados?.message) return dados.message
    if (err.message) return err.message
  }
  return err instanceof Error ? err.message : 'Falha na operação'
}

const CONDICOES_VAZIAS: CondicoesProposta = {
  aceite_pct: CONDICOES_PADRAO.aceite_pct,
  termino_pct: CONDICOES_PADRAO.termino_pct,
  credito: 0,
  sinal_valor: 0,
  saldo_valor: 0,
  total: 0,
  padrao: CONDICOES_PADRAO,
  descricao: '',
}

export default function PropostaPainel({ pedidoId }: { pedidoId: string }) {
  const [propostas, setPropostas] = useState<Proposta[]>([])
  const [selecionada, setSelecionada] = useState<Proposta | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [montando, setMontando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  const [editandoCondicoes, setEditandoCondicoes] = useState(false)
  const [aceitePct, setAceitePct] = useState(String(CONDICOES_PADRAO.aceite_pct))
  const [credito, setCredito] = useState('0')
  const [motivoCondicoes, setMotivoCondicoes] = useState('')

  const [motivoAprovacao, setMotivoAprovacao] = useState('')
  // Amostras (correção do champion 30/10): conteúdo do documento, obrigatório para o aceite.
  const [editandoAmostras, setEditandoAmostras] = useState(false)
  const [linhasAmostras, setLinhasAmostras] = useState<
    { produto_id: string; descricao: string; lote: string; validade: string; aprovada: boolean }[]
  >([])

  const carregar = useCallback(async () => {
    if (!pedidoId) return
    setCarregando(true)
    try {
      const lista = await pb.collection('propostas').getFullList<Proposta>({
        filter: `pedido_id = "${pedidoId}"`,
        sort: '-versao,-created',
      })
      const vigentes = lista.filter((p) => !p.substituido_por)
      setPropostas(vigentes)
      setSelecionada((atual) => {
        if (atual) {
          const ainda = vigentes.find((p) => p.id === atual.id)
          if (ainda) return ainda
        }
        return vigentes[0] || null
      })
      setErro('')
    } catch (e) {
      setErro('Não foi possível carregar as propostas deste pedido: ' + mensagemDoErro(e))
    } finally {
      setCarregando(false)
    }
  }, [pedidoId])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function montar() {
    setMontando(true)
    setErro('')
    setAviso('')
    try {
      const nova = await pb.collection('propostas').create<Proposta>({
        pedido_id: pedidoId,
        motivo: 'Montagem da proposta a partir do pedido (T-F3-003)',
      })
      await carregar()
      const completa = await pb.collection('propostas').getOne<Proposta>(nova.id!)
      setSelecionada(completa)
      setAviso(
        `Proposta ${completa.proposta_id} montada como RASCUNHO — confira o documento e marque como revisada quando estiver pronto.`,
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setMontando(false)
    }
  }

  async function revisar() {
    if (!selecionada?.id) return
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'revisar',
        motivo: 'Revisão do vendedor concluída (T-F3-003)',
      })
      await carregar()
      setAviso(
        'Proposta revisada — pronta para envio. O envio com registro de destinatário entra na SPEC-3-004.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function abrirCondicoes() {
    const c = selecionada
      ? parseJson<CondicoesProposta>(selecionada.condicoes, CONDICOES_VAZIAS)
      : null
    setAceitePct(String(c ? c.aceite_pct : CONDICOES_PADRAO.aceite_pct))
    setCredito(String(c ? c.credito : 0))
    setMotivoCondicoes('')
    setEditandoCondicoes(true)
    setErro('')
    setAviso('')
  }

  async function salvarCondicoes() {
    if (!selecionada?.id) return
    const aceite = Number(aceitePct)
    if (isNaN(aceite) || aceite <= 0 || aceite >= 100) {
      setErro(
        'O percentual do aceite precisa ficar entre 1 e 99 — o restante vai no término da produção.',
      )
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'alterar_condicoes',
        aceite_pct: aceite,
        termino_pct: 100 - aceite,
        credito: Number(credito) || 0,
        motivo: motivoCondicoes || 'Alteração de condições de pagamento (T-F3-003)',
      })
      await carregar()
      setEditandoCondicoes(false)
      setAviso(
        aceite === CONDICOES_PADRAO.aceite_pct && (Number(credito) || 0) === 0
          ? 'Condições padrão da Florus restauradas (80% no aceite / 20% no término).'
          : 'Condições alteradas — a proposta fica aguardando aprovação de um gestor antes de poder ser enviada.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  async function aprovarCondicoes() {
    if (!selecionada?.id) return
    if (motivoAprovacao.trim().length < 10) {
      setErro('O motivo da aprovação precisa ter no mínimo 10 caracteres — ele fica na auditoria.')
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'aprovar_condicoes',
        motivo: motivoAprovacao.trim(),
      })
      await carregar()
      setMotivoAprovacao('')
      setAviso('Condições aprovadas — a proposta pode seguir para a revisão do vendedor.')
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function abrirAmostras() {
    const atuais = selecionada
      ? parseJson<AmostraProposta[]>(selecionada.amostras, [])
      : ([] as AmostraProposta[])
    const base =
      atuais.length > 0
        ? atuais.map((a) => ({ ...a }))
        : (parseJson<LinhaProposta[]>(selecionada?.produtos ?? '[]', []).map((l) => ({
            produto_id: l.produto_id || '',
            descricao: l.produto || '',
            lote: '',
            validade: '',
            aprovada: false,
          })) as {
            produto_id: string
            descricao: string
            lote: string
            validade: string
            aprovada: boolean
          }[])
    setLinhasAmostras(base)
    setEditandoAmostras(true)
    setErro('')
    setAviso('')
  }

  function mudarAmostra(i: number, campo: string, valor: string | boolean) {
    setLinhasAmostras((atual) => atual.map((a, idx) => (idx === i ? { ...a, [campo]: valor } : a)))
  }

  async function salvarAmostras() {
    if (!selecionada?.id) return
    const preenchidas = linhasAmostras.filter((a) => a.descricao.trim() || a.lote.trim())
    if (preenchidas.length === 0) {
      setErro(
        'Registre ao menos uma amostra com lote — a proposta só é aceita com a indicação das amostras aprovadas.',
      )
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'registrar_amostras',
        amostras: preenchidas,
        motivo: 'Registro das amostras enviadas ao cliente (T-F3-003)',
      })
      await carregar()
      setEditandoAmostras(false)
      setAviso(
        'Amostras registradas na proposta — o cliente indica no retorno assinado quais aprovou.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function imprimir() {
    window.print()
  }

  if (!pedidoId) return null

  const pendencias = selecionada
    ? parseJson<PendenciaProposta[]>(selecionada.pendencias, [])
    : ([] as PendenciaProposta[])
  const bloqueios = pendencias.filter((p) => p.bloqueia_envio)
  const alertas = pendencias.filter((p) => !p.bloqueia_envio)
  const cond = selecionada
    ? parseJson<CondicoesProposta>(selecionada.condicoes, CONDICOES_VAZIAS)
    : null
  const ehAutorDaProposta = !!selecionada && selecionada.vendedor_id === pb.authStore.model?.id
  const podeAprovar = podeVerTudo() && !ehAutorDaProposta && papelAtual() !== ''
  const rascunho = selecionada?.estado === 'rascunho'
  const precisaAprovacao = selecionada?.condicoes_estado === 'aguardando_aprovacao'

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <FileText className="h-4 w-4" />
          Proposta comercial
        </h3>
        {!selecionada && (
          <Button size="sm" onClick={montar} disabled={montando}>
            {montando ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                Montando…
              </>
            ) : (
              'Montar proposta'
            )}
          </Button>
        )}
      </div>

      {/* Emenda 30/10 — achado do teste do champion: os botões existiam, mas espremidos na
          linha do título, e passavam despercebidos ("não tem botão... ou eu não achei").
          Defeito de tela, não falta do recurso: as ações vão em bloco próprio, com o rótulo
          COMPLETO e uma linha dizendo onde clicar. */}
      {selecionada && (
        <div className="rounded-lg border-2 border-sky-300 bg-sky-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-900">
            Ações da proposta {selecionada.proposta_id}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="bg-white" onClick={imprimir}>
              <Printer className="mr-1 h-4 w-4" />
              Imprimir / Salvar PDF
            </Button>
            {rascunho && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={abrirCondicoes}
                disabled={salvando || editandoCondicoes}
              >
                Alterar condições de pagamento
              </Button>
            )}
            {rascunho && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={abrirAmostras}
                disabled={salvando || editandoAmostras}
              >
                Registrar amostras aprovadas
              </Button>
            )}
            {rascunho && (
              <Button size="sm" onClick={revisar} disabled={salvando || bloqueios.length > 0}>
                {salvando ? 'Salvando…' : 'Marcar como revisada'}
              </Button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-sky-800">
            “Imprimir / Salvar PDF” abre a janela de impressão do navegador — escolha “Salvar como
            PDF” no destino. Alteração de condições fica pendente até um gestor aprovar. As amostras
            aprovadas são condição para a Florus aceitar a proposta.
          </p>
        </div>
      )}

      {erro && (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {erro}
        </div>
      )}
      {aviso && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {aviso}
        </div>
      )}

      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando propostas…</p>
      ) : !selecionada ? (
        <p className="text-sm text-muted-foreground">
          Este pedido ainda não tem proposta. Use “Montar proposta” — o sistema junta os blocos de
          conteúdo aprovados, a tabela de produtos com o preço vigente do catálogo e o investimento
          calculado (quando existir).
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="font-mono text-muted-foreground">{selecionada.proposta_id}</span>
            <Badge className={corDoEstado(selecionada.estado)}>
              {ROTULO_ESTADO[selecionada.estado]}
            </Badge>
            <span className="text-muted-foreground">
              versão {selecionada.versao} · emitida {fmtData(selecionada.data_proposta)} · válida
              até {fmtData(selecionada.validade_ate)} ({selecionada.validade_dias} dias)
            </span>
            {propostas.length > 1 && (
              <Select
                value={selecionada.id}
                onValueChange={(id) => {
                  const p = propostas.find((x) => x.id === id)
                  if (p) setSelecionada(p)
                }}
              >
                <SelectTrigger className="ml-auto w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {propostas.map((p) => (
                    <SelectItem key={p.id} value={p.id!}>
                      {p.proposta_id} — v{p.versao}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div
            className={
              'rounded-md border px-3 py-2 text-sm ' + corDoCondicoes(selecionada.condicoes_estado)
            }
          >
            <p className="font-medium">{cond?.descricao || 'Condições de pagamento'}</p>
            <p className="text-xs">
              Sinal {fmtBRL(cond?.sinal_valor)} · saldo {fmtBRL(cond?.saldo_valor)}
              {cond && cond.credito > 0 ? ` · crédito abatido ${fmtBRL(cond.credito)}` : ''}
            </p>
            {precisaAprovacao && (
              <div className="mt-2 space-y-2">
                <p className="text-xs font-medium">
                  Alteração fora do padrão Florus ({CONDICOES_PADRAO.aceite_pct}% no aceite /{' '}
                  {CONDICOES_PADRAO.termino_pct}% no término) — precisa da aprovação de um gestor.
                  {ehAutorDaProposta
                    ? ' Quem montou a proposta não aprova a própria alteração: peça a outro gestor.'
                    : ''}
                </p>
                {podeAprovar && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[280px] flex-1">
                      <Label className="text-xs">Motivo da aprovação (mín. 10 caracteres)</Label>
                      <Input
                        value={motivoAprovacao}
                        onChange={(e) => setMotivoAprovacao(e.target.value)}
                        placeholder="Ex.: negociação aprovada com o cliente em 29/10"
                      />
                    </div>
                    <Button size="sm" onClick={aprovarCondicoes} disabled={salvando}>
                      <ShieldCheck className="mr-1 h-4 w-4" />
                      Aprovar condições
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {editandoAmostras && (
            <div className="space-y-2 rounded-md border-2 border-emerald-300 bg-emerald-50 px-3 py-2">
              <p className="text-sm font-medium text-emerald-900">
                Amostras aprovadas — a proposta só é aceita pela Florus com esta indicação (ID ·
                descrição · lote · validade).
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-emerald-900">
                      <th className="px-1 py-1">Aprovada</th>
                      <th className="px-1 py-1">ID</th>
                      <th className="px-1 py-1">Descrição do produto</th>
                      <th className="px-1 py-1">Lote</th>
                      <th className="px-1 py-1">Validade</th>
                      <th className="px-1 py-1"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhasAmostras.map((a, i) => (
                      <tr key={i}>
                        <td className="px-1 py-1">
                          <input
                            type="checkbox"
                            checked={a.aprovada}
                            onChange={(e) => mudarAmostra(i, 'aprovada', e.target.checked)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 w-24 bg-white"
                            value={a.produto_id}
                            onChange={(e) => mudarAmostra(i, 'produto_id', e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 bg-white"
                            value={a.descricao}
                            onChange={(e) => mudarAmostra(i, 'descricao', e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 w-28 bg-white"
                            value={a.lote}
                            onChange={(e) => mudarAmostra(i, 'lote', e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 w-28 bg-white"
                            placeholder="MM/AAAA"
                            value={a.validade}
                            onChange={(e) => mudarAmostra(i, 'validade', e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setLinhasAmostras((atual) => atual.filter((_, idx) => idx !== i))
                            }
                          >
                            Remover
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white"
                  onClick={() =>
                    setLinhasAmostras((atual) => [
                      ...atual,
                      { produto_id: '', descricao: '', lote: '', validade: '', aprovada: false },
                    ])
                  }
                >
                  + Adicionar amostra
                </Button>
                <Button size="sm" onClick={salvarAmostras} disabled={salvando}>
                  {salvando ? 'Salvando…' : 'Salvar amostras'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditandoAmostras(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {editandoCondicoes && (
            <div className="space-y-2 rounded-md border-2 border-sky-300 bg-sky-50 px-3 py-2">
              <p className="text-sm font-medium text-sky-900">
                Condições de pagamento — padrão da Florus: {CONDICOES_PADRAO.aceite_pct}% no aceite
                da proposta e {CONDICOES_PADRAO.termino_pct}% no término da produção.
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <div>
                  <Label className="text-xs">% no aceite da proposta</Label>
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={aceitePct}
                    onChange={(e) => setAceitePct(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    O restante ({(100 - (Number(aceitePct) || 0)).toFixed(0)}%) vai no término da
                    produção.
                  </p>
                </div>
                <div>
                  <Label className="text-xs">Crédito a abater (R$)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={credito}
                    onChange={(e) => setCredito(e.target.value)}
                  />
                </div>
                <div>
                  <Label className="text-xs">Motivo da alteração (opcional)</Label>
                  <Input
                    value={motivoCondicoes}
                    onChange={(e) => setMotivoCondicoes(e.target.value)}
                    placeholder="Ex.: cliente pediu parcelamento diferente"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={salvarCondicoes} disabled={salvando}>
                  {salvando ? 'Salvando…' : 'Salvar condições'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditandoCondicoes(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {bloqueios.length > 0 && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
              <p className="font-medium">Pendências que bloqueiam o envio ({bloqueios.length}):</p>
              <ul className="list-disc pl-5">
                {bloqueios.map((p, i) => {
                  const r = pendenciaLegivel(p)
                  return (
                    <li key={i}>
                      {r.rotulo}
                      {r.dono ? <span className="text-xs"> — responsável: {r.dono}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {alertas.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">Pontos de atenção (não bloqueiam):</p>
              <ul className="list-disc pl-5">
                {alertas.map((p, i) => {
                  const r = pendenciaLegivel(p)
                  return (
                    <li key={i}>
                      {r.rotulo}
                      {r.dono ? <span className="text-xs"> — responsável: {r.dono}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {bloqueios.length === 0 && (
            <p className="flex items-center gap-1 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Sem pendências bloqueantes — esta proposta pode ser revisada e impressa.
            </p>
          )}

          {selecionada.estado === 'rascunho' && (
            <p className="text-xs text-muted-foreground">
              Enquanto for rascunho, a proposta não pode ser enviada: o envio só existe depois da
              revisão do vendedor (e, no sistema, a partir da SPEC-3-004).
            </p>
          )}

          <PropostaDocumento proposta={selecionada} />

          {/* Segunda porta de saída: o botão fica JUNTO do documento, que é onde a pessoa
              está olhando quando termina de conferir. */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-neutral-50 px-3 py-2">
            <p className="text-sm text-muted-foreground">
              Este é o documento que o cliente recebe. Imprima ou salve em PDF pelo navegador.
            </p>
            <Button variant="outline" size="sm" onClick={imprimir}>
              <Printer className="mr-1 h-4 w-4" />
              Imprimir / Salvar PDF
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Fonte:</span> {selecionada.fonte}
            {selecionada.investimento_estado
              ? ` · investimento: ${selecionada.investimento_estado}`
              : ' · investimento ainda não calculado'}
          </p>
        </div>
      )}
    </section>
  )
}
