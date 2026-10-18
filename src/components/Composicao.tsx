/* Composição e cálculo de lote — T-F2-003 (SPEC-2-002, onda 3).
   Para cada produto da Avaliação do Pedido, o vendedor VINCULA o produto do catálogo
   (Select — mesmo padrão da Cotação) e o sistema calcula server-side: conversão un → kg
   com a fórmula do catálogo, lote mínimo, diferença, quantidade sugerida e a REGRA usada
   (precedência do champion 15/10: pedido ≥ mínimo → sugere o pedido do cliente;
   abaixo → sugere o mínimo + alerta nomeado ao vendedor).
   Linha sem dado (produto não aprovado, tamanho/qtd ausente, densidade ausente em mL)
   fica `nao_calculavel` com a pendência nomeada — nunca viável, nunca trava as demais.
   Exceção (manter pedido abaixo do mínimo) exige motivo ≥ 10 — auditada (RN-2.008).
   NÃO altera a Cotação (trava 16/09) nem a Avaliação (trava 26/08) — leitura delas. */
import { useEffect, useState } from 'react'
// BUG corrigido (relato do champion 18/10): "import pb from 'pocketbase'" criava uma
// instância NOVA do SDK, sem o authStore do app — toda leitura de composição/produtos
// caía no catch e a seção mostrava "Falha ao carregar a composição". O padrão do app
// (TrelloBoard/CatalogoProdutos/FormularioPedido) é a instância autenticada do client.
import pb from '@/lib/pocketbase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'

interface ProdutoCatalogo {
  id: string
  produto_id: string
  nome: string
  sku: string
  linha: string
  unidade: 'mL' | 'g' | ''
  densidade: number | null
  preco_kg: number | null
  lote_minimo: number | null
  fonte: string
  status: string
}

interface LinhaComposicao {
  id: string
  pedido_id: string
  produto_id: string
  produto_nome: string
  sku: string
  linha: string
  unidade: 'mL' | 'g' | ''
  tamanho: number
  quantidade: number
  densidade: number
  quantidade_kg: number
  lote_minimo_kg: number
  dentro_do_minimo: boolean
  lote_sugerido_kg: number
  lote_sugerido_un: number
  regra_aplicada: string
  alerta: string
  estado: 'calculado' | 'nao_calculavel' | 'revisao_necessaria' | ''
  pendencias: string[]
  fomula_usada: string
  fonte: string
  excecao_minimo: boolean
  motivo_ajuste: string
  substituido_por: string
}

const ROTULO_PEND: Record<string, string> = {
  // EMENDA champion 15/10: densidade não é exigida — g e mL são iguais no cálculo
  'campo_minimo_ausente:unidade': 'Unidade ausente no catálogo',
  'campo_minimo_ausente:lote_minimo': 'Lote mínimo ausente no catálogo',
  'dado_ausente:tamanho': 'Tamanho não informado na linha',
  'dado_ausente:quantidade': 'Quantidade não informada na linha',
}
function rotuloPend(p: string): string {
  if (p.startsWith('produto_nao_aprovado_ou_inexistente'))
    return 'Produto não aprovado/inexistente no catálogo'
  if (p.startsWith('campo_minimo_ausente:') || p.startsWith('dado_ausente:'))
    return ROTULO_PEND[p] ?? 'Campo mínimo ausente: ' + p.split(':')[1]
  return ROTULO_PEND[p] ?? p
}

export default function Composicao({
  pedidoId,
  produtos,
}: {
  pedidoId: string
  produtos: { produto: string; tamanho: string; quantidade: string; produto_id?: string }[]
}) {
  const [catalogo, setCatalogo] = useState<ProdutoCatalogo[]>([])
  // E2 (champion 18/10, v0.0.133): FIM DO VÍNCULO MANUAL — o produto escolhido na
  // Cotação (gravado em produto_id no item da Avaliação) é o vínculo único.
  const [linhas, setLinhas] = useState<LinhaComposicao[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState(false)
  const [motivoExcecao, setMotivoExcecao] = useState('')
  const [salvandoExcecao, setSalvandoExcecao] = useState<string | null>(null)
  const [calculando, setCalculando] = useState<number | null>(null)

  useEffect(() => {
    async function carregarCatalogo() {
      try {
        const ps = await pb.collection('produtos').getFullList<ProdutoCatalogo & { id: string }>({
          filter: "status = 'aprovado'",
          sort: 'nome',
        })
        setCatalogo(ps)
      } catch {
        // catálogo indisponível: linhas ficam não calculadas — nunca inventar
      }
    }
    carregarCatalogo()
  }, [])

  async function carregar() {
    if (!pedidoId) return
    setCarregando(true)
    try {
      const ps = await pb.collection('composicao').getFullList<LinhaComposicao & { id: string }>({
        filter: "pedido_id = '" + pedidoId + "'",
        sort: 'created',
      })
      // linhas de prova/limpeza (substituido_por) ficam fora da tela — histórico preservado
      setLinhas(ps.filter((x) => !x.substituido_por))
      setErro(false)
    } catch {
      setErro(true)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoId])

  // Cria/atualiza a linha de composição de UM produto da Avaliação (cálculo server-side)
  async function calcularLinha(idx: number) {
    const item = produtos[idx]
    if (!item) return
    // E2: o vínculo vem da seleção da Cotação (produto_id no item) — nunca pedido de novo
    const pidVinc = item.produto_id
    if (!pidVinc) {
      toast({
        title: 'Selecione o produto na Cotação acima',
        description:
          'A composição usa o produto escolhido na Cotação — selecione-o lá e clique em Calcular aqui.',
        variant: 'destructive',
      })
      return
    }
    const tamanho = parseFloat((item.tamanho || '').replace(',', '.'))
    const quantidade = parseInt((item.quantidade || '').replace(/\D/g, ''), 10)
    if (isNaN(tamanho) || tamanho <= 0 || isNaN(quantidade) || quantidade <= 0) {
      toast({
        title: 'Preencha tamanho e quantidade na Avaliação',
        description: 'A composição calcula a partir da linha da Avaliação do Pedido.',
        variant: 'destructive',
      })
      return
    }
    setCalculando(idx)
    try {
      const existente = linhas.find((l) => l.produto_id === pidVinc)
      if (existente) {
        await pb.collection('composicao').update(existente.id, {
          tamanho,
          quantidade,
          motivo: 'Recálculo da composição a partir da Avaliação do Pedido',
        })
      } else {
        await pb.collection('composicao').create({
          pedido_id: pedidoId,
          produto_id: pidVinc,
          produto_nome: item.produto,
          tamanho,
          quantidade,
        })
      }
      await carregar()
      toast({ title: 'Linha calculada', description: 'Conversão, mínimo e sugestão atualizados.' })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao calcular a linha'
      toast({ title: 'Não calculou', description: msg, variant: 'destructive' })
    } finally {
      setCalculando(null)
    }
  }

  // Exceção auditada: manter o pedido do cliente abaixo do mínimo (RN-2.008)
  async function aplicarExcecao(l: LinhaComposicao) {
    if (motivoExcecao.trim().length < 10) {
      toast({
        title: 'Motivo obrigatório (mín. 10 caracteres)',
        description: 'A exceção fica registrada na auditoria com o motivo.',
        variant: 'destructive',
      })
      return
    }
    setSalvandoExcecao(l.id)
    try {
      await pb.collection('composicao').update(l.id, {
        excecao_minimo: true,
        motivo_ajuste: motivoExcecao.trim(),
      })
      setMotivoExcecao('')
      await carregar()
      toast({
        title: 'Exceção registrada',
        description: 'Pedido mantido abaixo do mínimo, com motivo na auditoria.',
      })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao registrar a exceção'
      toast({ title: 'Não registrou', description: msg, variant: 'destructive' })
    } finally {
      setSalvandoExcecao(null)
    }
  }

  if (!pedidoId) {
    return (
      <section className="space-y-2">
        <h3 className="text-base font-semibold border-b pb-1">Composição e cálculo de lote</h3>
        <p className="text-sm text-muted-foreground">
          Disponível após salvar o pedido (rascunho ou envio) — as linhas ficam vinculadas ao número
          do pedido.
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold border-b pb-1">Composição e cálculo de lote</h3>
      <p className="text-sm text-muted-foreground">
        Uma linha por produto da Avaliação: o produto já vem da sua seleção na Cotação — clique em
        Calcular e o sistema converte para kg (g e mL são iguais), compara com o lote mínimo e
        sugere a quantidade. Regra do champion: pedido ≥ mínimo → sugere o pedido do cliente; abaixo
        → sugere o mínimo e alerta o vendedor. Para produzir menos que o mínimo, use a exceção com
        motivo (fica auditada).
      </p>

      {produtos.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhum produto informado na Avaliação do Pedido ainda.
        </p>
      ) : carregando ? (
        <p className="text-sm text-muted-foreground">Carregando linhas…</p>
      ) : erro ? (
        <p className="text-sm text-red-500">
          Falha ao carregar a composição — tente novamente (os dados do pedido estão preservados).
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b">
                <th className="text-left px-3 py-2 font-medium min-w-[200px]">
                  Produto (da Avaliação)
                </th>
                <th className="text-left px-3 py-2 font-medium min-w-[220px]">
                  Produto do catálogo
                </th>
                <th className="text-right px-3 py-2 font-medium">Pedido</th>
                <th className="text-right px-3 py-2 font-medium">Convertido</th>
                <th className="text-right px-3 py-2 font-medium">Lote mín.</th>
                <th className="text-right px-3 py-2 font-medium">Sugerido</th>
                <th className="text-left px-3 py-2 font-medium min-w-[240px]">
                  Regra usada / alerta
                </th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {produtos.map((item, idx) => {
                const pidVinc = item.produto_id
                const l = linhas.find((x) => x.produto_id === pidVinc)
                const prodVinculado = catalogo.find((p) => p.produto_id === pidVinc)
                return (
                  <tr key={idx} className="border-t align-top">
                    <td className="px-3 py-2">
                      <div className="font-medium">{item.produto || '—'}</div>
                      <div className="text-xs text-muted-foreground">
                        {item.quantidade || '—'} un · {item.tamanho || '—'} · obj.{' '}
                        {item.objetivo_custo || '—'}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {/* E2 (champion 18/10): vínculo único = seleção da Cotação.
                          Mostra o produto escolhido lá; sem seletor duplicado. */}
                      {prodVinculado ? (
                        <div className="text-sm">
                          <div className="font-medium">{prodVinculado.nome}</div>
                          <div className="text-xs text-muted-foreground">
                            Selecionado na Cotação · ID {prodVinculado.produto_id}
                          </div>
                        </div>
                      ) : pidVinc ? (
                        <div className="text-xs text-muted-foreground">ID {pidVinc}</div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Selecione o produto na Cotação acima
                        </span>
                      )}
                    </td>
                    {!l || l.estado === 'nao_calculavel' ? (
                      <td
                        colSpan={5}
                        className="px-3 py-2 text-xs text-amber-700 bg-amber-50 max-w-[420px]"
                      >
                        {l
                          ? 'Não calculável — ' +
                            (l.pendencias || []).map(rotuloPend).join('; ') +
                            (l.fomula_usada ? ` · fórmula: ${l.fomula_usada}` : '')
                          : 'Não calculada ainda — vincule o produto e clique em Calcular'}
                      </td>
                    ) : (
                      <>
                        <td className="px-3 py-2 text-right">
                          {l.quantidade_kg} kg
                          <div className="text-xs text-muted-foreground">
                            {l.quantidade} un × {l.tamanho} {l.unidade}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">{l.lote_minimo_kg} kg</td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium">{l.lote_sugerido_kg} kg</div>
                          <div className="text-xs text-muted-foreground">
                            ≈ {l.lote_sugerido_un} un
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {l.regra_aplicada === 'excecao_pedido_do_cliente' ? (
                            <span className="text-blue-700">{l.alerta}</span>
                          ) : l.dentro_do_minimo ? (
                            <span className="text-green-700">
                              ✓ Pedido do cliente ({l.quantidade_kg} kg ≥ mínimo {l.lote_minimo_kg}{' '}
                              kg)
                            </span>
                          ) : (
                            <span className="text-amber-700">{l.alerta}</span>
                          )}
                          {l.fomula_usada && (
                            <div className="text-xs text-muted-foreground mt-1">
                              {l.fomula_usada}
                            </div>
                          )}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        disabled={calculando === idx}
                        onClick={() => calcularLinha(idx)}
                      >
                        {calculando === idx ? 'Calculando…' : l ? 'Recalcular' : 'Calcular'}
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Exceção auditada (RN-2.008): manter pedido abaixo do mínimo */}
      {linhas.some((l) => !l.dentro_do_minimo && l.estado === 'calculado' && !l.excecao_minimo) && (
        <div className="border border-amber-200 bg-amber-50 rounded-md p-3 space-y-2">
          <Label className="text-sm font-medium">
            Manter um pedido abaixo do lote mínimo? (exceção auditada)
          </Label>
          <p className="text-xs text-muted-foreground">
            Preencha o motivo (mín. 10 caracteres) e clique em &quot;Aplicar exceção&quot; na linha.
            O pedido do cliente é mantido e o motivo fica na auditoria.
          </p>
          <Input
            value={motivoExcecao}
            onChange={(e) => setMotivoExcecao(e.target.value)}
            placeholder="Ex.: cliente confirmou pedido piloto para teste de mercado"
          />
          <div className="flex flex-wrap gap-2">
            {linhas
              .filter((l) => !l.dentro_do_minimo && l.estado === 'calculado' && !l.excecao_minimo)
              .map((l) => (
                <Button
                  key={l.id}
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={salvandoExcecao === l.id}
                  onClick={() => aplicarExcecao(l)}
                >
                  {salvandoExcecao === l.id ? 'Aplicando…' : `Aplicar exceção — ${l.produto_nome}`}
                </Button>
              ))}
          </div>
        </div>
      )}
    </section>
  )
}
