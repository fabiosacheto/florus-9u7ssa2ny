/* Investimento do Pedido — T-F2-005 (SPEC-2-003, onda 5).
   Bloco de LEITURA (gestor/admin) no Detalhe do Pedido: total por linha e por projeto
   com componentes separados (formulação, Anvisa, serviços adicionais) e
   incluído/excluído/pendente EXPLÍCITOS (RN-2.011 — nada inferido, componente sem
   regra = pendente nomeado); comparação com a política mostrando a regra usada;
   sem política → revisao_de_preco (RN-2.012/2.014, I6 do champion 19/10).
   O cálculo é server-side (hook calculo_investimento) — esta tela só lê e permite
   RECALCULAR (idempotente, com trilha). NÃO altera a Cotação (trava 16/09) nem o
   formulário do vendedor (decisão 19/10: produção não é do vendedor). */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import pb from '@/lib/pocketbase/client'

interface ServicoDetalhe {
  id: string
  nome: string
  valor_un: number | null
  fonte: string
  estado: 'incluido' | 'pendente' | 'excluido'
}

interface LinhaInvestimento {
  item_id: string
  produto: string
  total: number | null
  componentes: {
    formulacao: number
    anvisa: number
    servicos: ServicoDetalhe[]
    servicos_total: number
  } | null
  pendencias: string[]
}

interface Investimento {
  id: string
  pedido_id: string
  total_linhas: string
  total_projeto: number
  componentes_projeto: string
  estado: 'calculado' | 'revisao_de_preco' | 'excecao' | 'aprovado' | ''
  pendencias: string
  comparacao: string
  fomula_usada: string
  versao: number
}

// PocketBase devolve campos JSON já parseados (objeto/lista) em algumas versões —
// aceitar ambos; JSON.parse em objeto lança TypeError e derruba a tela em silêncio.
function parseJson<T>(v: unknown, fallback: T): T {
  if (v && typeof v === 'object') return v as T
  try {
    return JSON.parse(String(v ?? '')) as T
  } catch {
    return fallback
  }
}

function fmt(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const ROTULO_PEND: Record<string, string> = {
  politica_ausente: 'Política de investimento não cadastrada',
  politica_sem_faixa: 'Total sem faixa correspondente na política',
}

function rotuloPend(p: string): string {
  if (p.startsWith('produto_nao_vinculado'))
    return 'Produto não vinculado na Cotação (selecione o produto lá)'
  if (p.startsWith('dado_ausente:')) return 'Dado ausente na linha: ' + p.split(':')[1]
  if (p.startsWith('componente_nao_cadastrado:')) return 'Serviço sem cadastro: ' + p.split(':')[1]
  if (p.startsWith('componente_sem_regra:'))
    return 'Serviço cadastrado sem regra de valor: ' + p.split(':')[1]
  if (p.startsWith('fonte_divergente:'))
    return 'Fonte divergente/vencida: ' + p.split(':').slice(1).join(':')
  return ROTULO_PEND[p] ?? p
}

export default function Investimento({ pedidoId }: { pedidoId: string }) {
  const [inv, setInv] = useState<Investimento | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [recalculando, setRecalculando] = useState(false)
  const [erro, setErro] = useState(false)

  const carregar = useCallback(async () => {
    if (!pedidoId) return
    setCarregando(true)
    try {
      const ps = await pb.collection('investimento').getList<Investimento & { id: string }>(1, 1, {
        filter: "pedido_id = '" + pedidoId + "' && substituido_por = ''",
        sort: '-versao',
      })
      setInv(ps.items[0] ?? null)
      setErro(false)
    } catch {
      setErro(true)
    } finally {
      setCarregando(false)
    }
  }, [pedidoId])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function recalcular() {
    if (!pedidoId || !inv) return
    setRecalculando(true)
    try {
      await pb.collection('investimento').update(inv.id, {
        motivo: 'Recálculo do investimento a partir do pedido (T-F2-005)',
      })
      await carregar()
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao recalcular o investimento'
      console.error(msg)
    } finally {
      setRecalculando(false)
    }
  }

  if (!pedidoId) return null

  const linhas: LinhaInvestimento[] = inv
    ? parseJson<LinhaInvestimento[]>(inv.total_linhas, [])
    : []
  const comps = inv ? parseJson<Record<string, number>>(inv.componentes_projeto, {}) : {}
  const pend: string[] = inv ? parseJson<string[]>(inv.pendencias, []) : []
  const revisao = inv?.estado === 'revisao_de_preco'

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between border-b pb-1">
        <h3 className="text-base font-semibold">Investimento do pedido (gestor)</h3>
        {inv && (
          <Button variant="outline" size="sm" onClick={recalcular} disabled={recalculando}>
            {recalculando ? 'Recalculando…' : 'Recalcular'}
          </Button>
        )}
      </div>

      {!inv ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {carregando
              ? 'Carregando…'
              : erro
                ? 'Falha ao carregar o investimento — tente novamente.'
                : 'Investimento ainda não calculado para este pedido.'}
          </p>
          {!carregando && !erro && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await pb.collection('investimento').create({
                    pedido_id: pedidoId,
                    motivo: 'Cálculo inicial do investimento (T-F2-005)',
                  })
                  await carregar()
                } catch (e: unknown) {
                  console.error(e)
                }
              }}
            >
              Calcular investimento
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Estado + comparação com a política (RN-2.012/2.014) */}
          <div
            className={
              'rounded-md border px-3 py-2 text-sm ' +
              (revisao
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-green-50 border-green-300 text-green-900')
            }
          >
            <p className="font-medium">
              {revisao
                ? 'Revisão de preço necessária (revisao_de_preco)'
                : 'Investimento calculado'}
            </p>
            <p>{inv.comparacao}</p>
          </div>

          {/* Pendências nomeadas (nunca estimadas) */}
          {pend.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
              <p className="font-medium">Pendências (nada foi estimado):</p>
              <ul className="list-disc pl-5">
                {pend.map((p, i) => (
                  <li key={i}>{rotuloPend(p)}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Total por linha com componentes (RN-2.011) */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-2 py-1">Produto</th>
                  <th className="px-2 py-1 text-right">Formulação</th>
                  <th className="px-2 py-1 text-right">Anvisa</th>
                  <th className="px-2 py-1 text-right">Serviços</th>
                  <th className="px-2 py-1 text-right">Total da linha</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l, i) => (
                  <tr key={i} className="border-b">
                    <td className="px-2 py-1">
                      {l.produto}
                      {l.pendencias.length > 0 && (
                        <span className="block text-xs text-red-600">
                          {l.pendencias.map((p) => rotuloPend(p)).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {l.componentes ? fmt(l.componentes.formulacao) : '—'}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {l.componentes ? fmt(l.componentes.anvisa) : '—'}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {l.componentes ? fmt(l.componentes.servicos_total) : '—'}
                    </td>
                    <td className="px-2 py-1 text-right font-medium">{fmt(l.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Serviços por linha — incluído/excluído/pendente explícito */}
          {linhas.some((l) => l.componentes?.servicos?.length) && (
            <div className="space-y-1">
              {linhas
                .filter((l) => l.componentes?.servicos?.length)
                .map((l, i) => (
                  <p key={i} className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{l.produto}</span> —{' '}
                    {l
                      .componentes!.servicos.map(
                        (s) =>
                          s.nome +
                          (s.estado === 'incluido'
                            ? ' (incluído: ' + fmt(s.valor_un) + '/un)'
                            : ' (pendente — sem regra cadastrada)'),
                      )
                      .join(' · ')}
                  </p>
                ))}
            </div>
          )}

          {/* Total do projeto + componentes do projeto */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 pt-1">
            <div className="rounded-md border px-3 py-2">
              <p className="text-xs text-muted-foreground">Formulação</p>
              <p className="text-sm font-medium">{fmt(comps.formulacao)}</p>
            </div>
            <div className="rounded-md border px-3 py-2">
              <p className="text-xs text-muted-foreground">Anvisa</p>
              <p className="text-sm font-medium">{fmt(comps.anvisa)}</p>
            </div>
            <div className="rounded-md border px-3 py-2">
              <p className="text-xs text-muted-foreground">Serviços adicionais</p>
              <p className="text-sm font-medium">
                {fmt(
                  (comps.lacre ?? 0) +
                    (comps.montagem_caixa ?? 0) +
                    (comps.rotulagem ?? 0) +
                    (comps.celofane ?? 0),
                )}
              </p>
            </div>
          </div>
          <div className="rounded-md border-2 border-primary/30 bg-primary/5 px-3 py-2">
            <p className="text-xs text-muted-foreground">Total do projeto</p>
            <p className="text-lg font-semibold">{fmt(inv.total_projeto)}</p>
          </div>

          {/* Fórmula usada (transparência) */}
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Cálculo:</span> {inv.fomula_usada || '—'}
          </p>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Fonte:</span> {inv.fonte} · versão {inv.versao}
          </p>
        </div>
      )}
    </section>
  )
}
