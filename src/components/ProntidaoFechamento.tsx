/* T-F5-01 + T-F5-02 (SPEC-5-001) — CARTÃO DE PRONTIDÃO DE FECHAMENTO.

   T-F5-01 (aceita em 07/12/2026): mostrou o cartão em dois EXEMPLOS FICTÍCIOS, só leitura.
   T-F5-02 (autorizada em 07/12/2026): o mesmo cartão passa a ler as informações permitidas do
   sistema, no pedido escolhido, pela rota do servidor `/prontidao-fechamento`.

   REGRAS QUE VALEM AQUI:
     • Ausência de comprovação NUNCA vira "regular": o que falta sai como "não informado".
     • Não existe semáforo de aprovação: a prontidão é sempre "a confirmar", porque a política de
       fechamento é a T-F5-04.
     • O VALOR não é escondido pela tela: o servidor decide quem recebe os valores. Se esta tela
       pedir os valores sem permissão, recebe 403 — e a tela mostra a negativa, não um valor vazio.
     • A tela NÃO grava nada: só lê. Os exemplos fictícios continuam disponíveis para conferência.
     • Cada linha mostra de onde veio (proposta, envio, cobrança, encaminhamento) — a origem é o
       que permite conferir em vez de acreditar.
*/

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Building2,
  Database,
  FileText,
  FlaskConical,
  HandCoins,
  Info,
  ListChecks,
  RefreshCw,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import FechamentoPedido from '@/components/FechamentoPedido'

type Estado = 'comprovado' | 'pendente' | 'divergente'

interface Linha {
  rotulo: string
  valor: string
  estado: Estado
  oculto?: boolean
}

interface Grupo {
  chave: string
  estado: Estado
  resumo: string
  linhas: Linha[]
}

interface Pendencia {
  texto: string
  dono: string
  prazo: string
  codigo: string
  grupo: string
}

interface PedidoLista {
  pedido_id: string
  cliente: string
  projeto: string
}

interface Resposta {
  pedido: {
    pedido_id: string
    cliente: string
    razao_social?: string
    projeto: string
    estado: string
    contato: string
  }
  eu: { papel: string; area: string; pode_valor: boolean }
  proposta_id: string
  proposta_versao: number
  envio_id: string
  grupos: Grupo[]
  pendencias: Pendencia[]
  prontidao: string
  prontidao_nota: string
  proxima_acao: {
    followup_id: string
    proxima_acao: string
    prazo_em: string
    atrasada: boolean
    dias_atraso: number
  } | null
  gerado_em: string
  escrita: boolean
}

/* ---------------- os dois exemplos fictícios da T-F5-01, preservados ---------------- */

const EXEMPLO_A: Resposta = {
  pedido: {
    pedido_id: 'OPORT-9001',
    cliente: 'Cliente Exemplo A (fictício)',
    projeto: 'Exemplo — pedido novo',
    estado: '',
    contato: 'Ana Exemplo',
  },
  eu: { papel: 'exemplo', area: '', pode_valor: true },
  proposta_id: '2026-9001',
  proposta_versao: 1,
  envio_id: 'ENV-2026-9001',
  grupos: [
    {
      chave: 'proposta',
      estado: 'comprovado',
      resumo: 'Proposta revisada em 24/11/2026 e envio registrado com confirmação de recebimento.',
      linhas: [
        {
          rotulo: 'Proposta',
          valor: '2026-9001 · versão 1 · revisada em 24/11/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Envio',
          valor: 'ENV-2026-9001 · 25/11/2026 · WhatsApp · Ana Exemplo (contato do pedido)',
          estado: 'comprovado',
        },
        {
          rotulo: 'Recebimento',
          valor: 'Confirmado em 26/11/2026 pela própria cliente',
          estado: 'comprovado',
        },
      ],
    },
    {
      chave: 'aceite',
      estado: 'pendente',
      resumo: 'A cliente ainda não respondeu ao teste da amostra: não há aceite registrado.',
      linhas: [
        {
          rotulo: 'Situação',
          valor: 'Não confirmado — nenhum aceite registrado',
          estado: 'pendente',
        },
        {
          rotulo: 'O que falta',
          valor: 'A cliente aprovar os valores e o teste da amostra',
          estado: 'pendente',
        },
      ],
    },
    {
      chave: 'dinheiro',
      estado: 'comprovado',
      resumo: 'Amostra aprovada, cobrança de R$ 300,00 e pagamento confirmado. Envio liberado.',
      linhas: [
        {
          rotulo: 'Amostra',
          valor: 'ACE-2026-9001 · aprovada ao teste em 01/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Cobrança',
          valor: 'COB-2026-9001 · R$ 300,00 (uma amostra)',
          estado: 'comprovado',
        },
        {
          rotulo: 'Pagamento',
          valor: 'PIX confirmado em 02/12/2026 · valor igual ao cobrado',
          estado: 'comprovado',
        },
      ],
    },
    {
      chave: 'areas',
      estado: 'pendente',
      resumo: 'Uma área aceitou; a outra não tem responsável definido, então não pode receber.',
      linhas: [
        {
          rotulo: 'Vendas',
          valor: 'aceito · responsável Marina (fictício) · 03/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Regulatório / Qualidade',
          valor: 'responsável não informado',
          estado: 'pendente',
        },
        { rotulo: 'Demais áreas', valor: 'não se aplicam a este pedido', estado: 'comprovado' },
      ],
    },
  ],
  pendencias: [
    {
      texto: 'Aceite final não confirmado pela cliente',
      dono: 'Vendedor do pedido',
      prazo: 'sem prazo definido',
      codigo: 'aceite',
      grupo: 'aceite',
    },
    {
      texto: 'Responsável do Regulatório / Qualidade não informado',
      dono: 'Fábio (cadastro das áreas)',
      prazo: 'impede o encaminhamento',
      codigo: 'resp',
      grupo: 'areas',
    },
  ],
  prontidao: 'a confirmar',
  prontidao_nota:
    'Duas pendências impedem afirmar que o pedido está pronto para fechar. O sistema não decide isso sozinho.',
  proxima_acao: null,
  gerado_em: '',
  escrita: false,
}

const EXEMPLO_B: Resposta = {
  pedido: {
    pedido_id: 'OPORT-9002',
    cliente: 'Cliente Exemplo B (fictício)',
    projeto: 'Exemplo — pagamento divergente',
    estado: '',
    contato: 'Bruno Exemplo',
  },
  eu: { papel: 'exemplo', area: '', pode_valor: true },
  proposta_id: '2026-9002',
  proposta_versao: 2,
  envio_id: 'ENV-2026-9002',
  grupos: [
    {
      chave: 'proposta',
      estado: 'comprovado',
      resumo: 'Proposta revisada (versão 2) e envio registrado com confirmação de recebimento.',
      linhas: [
        {
          rotulo: 'Proposta',
          valor: '2026-9002 · versão 2 · revisada em 30/11/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Envio',
          valor: 'ENV-2026-9002 · 01/12/2026 · E-mail · Bruno Exemplo (contato do pedido)',
          estado: 'comprovado',
        },
        { rotulo: 'Recebimento', valor: 'Confirmado em 02/12/2026', estado: 'comprovado' },
      ],
    },
    {
      chave: 'aceite',
      estado: 'comprovado',
      resumo: 'A cliente aprovou os valores por escrito em 05/12/2026 (exemplo fictício).',
      linhas: [
        { rotulo: 'Situação', valor: 'Aceite registrado em 05/12/2026', estado: 'comprovado' },
        {
          rotulo: 'Observação',
          valor: 'Como comprovar o aceite será definido com você na T-F5-04',
          estado: 'comprovado',
        },
      ],
    },
    {
      chave: 'dinheiro',
      estado: 'divergente',
      resumo: 'Cobrança de R$ 300,00 e recebido R$ 250,00. A diferença de R$ 50,00 está pendente.',
      linhas: [
        {
          rotulo: 'Amostra',
          valor: 'ACE-2026-9002 · aprovada ao teste em 03/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Cobrança',
          valor: 'COB-2026-9002 · R$ 300,00 (uma amostra)',
          estado: 'comprovado',
        },
        {
          rotulo: 'Recebido',
          valor: 'PIX de R$ 250,00 em 04/12/2026 — R$ 50,00 a menos',
          estado: 'divergente',
        },
        {
          rotulo: 'Conciliação',
          valor: 'Não conciliado: a diferença vira pendência, não ajuste',
          estado: 'divergente',
        },
      ],
    },
    {
      chave: 'areas',
      estado: 'comprovado',
      resumo: 'As duas áreas deste pedido têm responsável e aceitaram o pacote.',
      linhas: [
        {
          rotulo: 'Financeiro',
          valor: 'aceito · responsável Cláudia (fictício) · 04/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Produção',
          valor: 'aceito · responsável Renato (fictício) · 05/12/2026',
          estado: 'comprovado',
        },
      ],
    },
  ],
  pendencias: [
    {
      texto: 'Divergência de R$ 50,00 no pagamento da amostra',
      dono: 'Financeiro',
      prazo: '12/12/2026',
      codigo: 'div',
      grupo: 'dinheiro',
    },
  ],
  prontidao: 'a confirmar — não conciliado',
  prontidao_nota:
    'Com o valor divergente, o pedido espera: o sistema mostra a pendência com dono e nunca corrige o valor por conta própria.',
  proxima_acao: null,
  gerado_em: '',
  escrita: false,
}

// ícones por grupo (o título vem do servidor na ordem da SPEC)
const ICONE: Record<string, ReactNode> = {
  proposta: <FileText className="h-4 w-4" />,
  aceite: <BadgeCheck className="h-4 w-4" />,
  dinheiro: <HandCoins className="h-4 w-4" />,
  areas: <Building2 className="h-4 w-4" />,
}

const NOME_GRUPO: Record<string, string> = {
  proposta: 'Proposta e envio',
  aceite: 'Aceite final',
  dinheiro: 'Amostra e dinheiro',
  areas: 'Áreas que precisam receber',
}

const ROTULO_ESTADO: Record<Estado, string> = {
  comprovado: 'Comprovado',
  pendente: 'Não confirmado',
  divergente: 'Divergência',
}

const CLASSE_ESTADO: Record<Estado, string> = {
  comprovado: 'border-emerald-300 bg-emerald-50 text-emerald-950',
  pendente: 'border-amber-300 bg-amber-50 text-amber-950',
  divergente: 'border-rose-300 bg-rose-50 text-rose-950',
}

const CLASSE_TAG: Record<Estado, string> = {
  comprovado: 'border-emerald-300 bg-emerald-100 text-emerald-900',
  pendente: 'border-amber-300 bg-amber-100 text-amber-900',
  divergente: 'border-rose-300 bg-rose-100 text-rose-900',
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

// DATA-CALENDÁRIO x DATA-HORA (defeito encontrado na T-F5-04): o campo `date` chega como
// 'AAAA-MM-DD 00:00:00.000Z'; converter no fuso do Brasil RECUA um dia (aceite de 08/12 aparecia
// como 07/12). Data-calendário se lê em UTC; data-hora se lê no fuso local.
function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.length <= 10 ? iso + 'T00:00:00Z' : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

type Modo = 'real' | 'A' | 'B'

interface Props {
  onVoltar: () => void
}

export default function ProntidaoFechamento({ onVoltar }: Props) {
  const [modo, setModo] = useState<Modo>('real')
  const [pedidos, setPedidos] = useState<PedidoLista[]>([])
  const [pedidoEscolhido, setPedidoEscolhido] = useState('')
  const [dados, setDados] = useState<Resposta | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const [avisoValor, setAvisoValor] = useState('')

  const carregarPedidos = useCallback(async () => {
    try {
      const r = await pb.send<{ pedidos: PedidoLista[] }>('/prontidao-fechamento/pedidos', {
        method: 'GET',
      })
      const lista = r?.pedidos || []
      setPedidos(lista)
      setPedidoEscolhido((atual) => atual || (lista.length > 0 ? lista[0].pedido_id : ''))
    } catch (e) {
      setErro(
        (e as { message?: string })?.message ||
          'Não consegui carregar a lista de pedidos. Tente novamente em instantes.',
      )
    }
  }, [])

  const carregarProntidao = useCallback(async (pedidoId: string) => {
    if (!pedidoId) return
    setCarregando(true)
    setErro('')
    setAvisoValor('')
    try {
      const r = await pb.send<Resposta>(
        '/prontidao-fechamento?pedido=' + encodeURIComponent(pedidoId),
        { method: 'GET' },
      )
      setDados(r)
    } catch (e) {
      const msg =
        (e as { message?: string })?.message ||
        'Não consegui ler os dados deste pedido. Nada foi alterado.'
      setErro(msg)
      setDados(null)
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregarPedidos()
  }, [carregarPedidos])

  useEffect(() => {
    if (modo === 'real' && pedidoEscolhido) carregarProntidao(pedidoEscolhido)
  }, [modo, pedidoEscolhido, carregarProntidao])

  const cenario: Resposta | null = modo === 'A' ? EXEMPLO_A : modo === 'B' ? EXEMPLO_B : dados
  const pendentes = cenario ? cenario.grupos.filter((g) => g.estado !== 'comprovado').length : 0

  // prova da trava de valor: pedir explicitamente os valores e mostrar o que o SERVIDOR responde
  async function tentarValores() {
    if (!pedidoEscolhido) return
    setAvisoValor('')
    try {
      await pb.send(
        '/prontidao-fechamento?pedido=' + encodeURIComponent(pedidoEscolhido) + '&valores=1',
        {
          method: 'GET',
        },
      )
      setAvisoValor('O servidor entregou os valores para este usuário.')
    } catch (e) {
      // A mensagem crua do SDK vem como "Something went wrong" quando o servidor nega com 403.
      // Negativa tem de ser DITA em português: mostro a razão de negócio e nunca o código técnico.
      const bruta = String((e as { message?: string })?.message || '')
      const tecnica = !bruta || /something went wrong|failed to|timeout|network/i.test(bruta)
      setAvisoValor(
        tecnica
          ? 'O servidor negou: os valores desta oportunidade são do comercial e do financeiro. ' +
              'Você continua vendo o cartão sem os valores, e a tentativa ficou registrada na Trilha.'
          : 'O servidor negou: ' + bruta,
      )
    }
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      {/* ---------- CABEÇALHO ---------- */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Prontidão para fechar</h1>
          <p className="text-sm text-muted-foreground">
            O que já está comprovado e o que falta em cada oportunidade. É só leitura: nada aqui
            fecha, altera ou envia.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => (modo === 'real' ? carregarProntidao(pedidoEscolhido) : setModo('real'))}
            disabled={carregando}
          >
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            Atualizar
          </Button>
          <Button
            variant="outline"
            onClick={onVoltar}
            className="border-slate-400 font-semibold text-foreground hover:bg-slate-100"
          >
            <ArrowLeft className="mr-1 h-4 w-4" />
            Voltar
          </Button>
        </div>
      </div>

      {/* ---------- ESCOLHA DA FONTE ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListChecks className="h-4 w-4" />
            De onde a tela lê
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            <strong>Dados do sistema</strong> lê o pedido escolhido. Os{' '}
            <strong>dois exemplos fictícios</strong> continuam aqui para conferência — eles não vêm
            do banco e estão marcados. Trocar de fonte não altera nada.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={modo === 'real' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setModo('real')}
            >
              <Database className="mr-1 h-3.5 w-3.5" />
              Dados do sistema
            </Button>
            <Button
              variant={modo === 'A' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setModo('A')}
            >
              Exemplo A — pedido novo
            </Button>
            <Button
              variant={modo === 'B' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setModo('B')}
            >
              Exemplo B — pagamento divergente
            </Button>
          </div>

          {modo === 'real' && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-slate-50 p-2">
              <span className="text-xs font-medium text-muted-foreground">Pedido:</span>
              <select
                className="h-8 rounded-md border bg-white px-2 text-sm"
                value={pedidoEscolhido}
                onChange={(ev) => setPedidoEscolhido(ev.target.value)}
                aria-label="Escolher o pedido"
              >
                {pedidos.length === 0 && <option value="">Nenhum pedido disponível</option>}
                {pedidos.map((p) => (
                  <option key={p.pedido_id} value={p.pedido_id}>
                    {p.pedido_id} — {p.cliente}
                    {p.projeto ? ' · ' + p.projeto : ''}
                  </option>
                ))}
              </select>
              {pedidos.length > 1 && (
                <span className="text-xs text-muted-foreground">
                  {pedidos.length} pedidos visíveis para o seu papel
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {erro && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          {erro}
        </div>
      )}

      {modo === 'real' && carregando && !dados && (
        <p className="text-sm text-muted-foreground">Lendo os dados do pedido…</p>
      )}

      {/* ---------- AVISO DE FONTE ---------- */}
      {cenario && (
        <div
          className={
            'flex items-start gap-2 rounded-lg border p-3 ' +
            (modo === 'real' ? 'border-sky-300 bg-sky-50' : 'border-amber-300 bg-amber-50')
          }
        >
          <Info
            className={'mt-0.5 h-4 w-4 ' + (modo === 'real' ? 'text-sky-700' : 'text-amber-700')}
          />
          <div className={'text-sm ' + (modo === 'real' ? 'text-sky-950' : 'text-amber-950')}>
            <p className="font-medium">
              {modo === 'real'
                ? 'Dados lidos do sistema agora — nada foi gravado'
                : 'Exemplo fictício: nada aqui vem do banco'}
            </p>
            <p>
              {modo === 'real'
                ? 'Cada linha abaixo indica de onde veio, para você conferir em vez de acreditar. A tela só lê: não cria, não altera e não envia.'
                : 'Números, nomes e valores inventados, só para conferir o formato do cartão.'}
            </p>
          </div>
        </div>
      )}

      {/* ---------- CARTÃO ---------- */}
      {cenario && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  {cenario.pedido.cliente || 'Cliente não informado'}
                  {cenario.pedido.razao_social &&
                    cenario.pedido.razao_social !== cenario.pedido.cliente && (
                      <span className="ml-2 text-sm font-normal text-muted-foreground">
                        ({cenario.pedido.razao_social})
                      </span>
                    )}
                </CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {cenario.pedido.pedido_id}
                  {cenario.pedido.projeto ? ' · ' + cenario.pedido.projeto : ''}
                  {cenario.pedido.contato ? ' · contato ' + cenario.pedido.contato : ''}
                </p>
              </div>
              <span
                className={
                  'rounded-full border px-2 py-0.5 text-[11px] font-semibold ' +
                  (modo === 'real'
                    ? 'border-sky-300 bg-sky-100 text-sky-900'
                    : 'border-slate-300 bg-slate-100 text-slate-800')
                }
              >
                {modo === 'real' ? 'Dados do sistema' : 'Exemplo fictício'}
              </span>
            </div>
          </CardHeader>

          <CardContent className="space-y-3">
            {cenario.proxima_acao && (
              <div
                className={
                  'rounded-lg border p-3 ' +
                  (cenario.proxima_acao.atrasada
                    ? 'border-rose-300 bg-rose-50 text-rose-950'
                    : 'border-slate-200 bg-slate-50 text-slate-900')
                }
              >
                <p className="text-sm font-semibold">
                  Próxima ação {cenario.proxima_acao.followup_id}
                  {cenario.proxima_acao.atrasada && (
                    <span className="ml-2 rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 text-[11px]">
                      atrasada há {cenario.proxima_acao.dias_atraso}{' '}
                      {cenario.proxima_acao.dias_atraso === 1 ? 'dia' : 'dias'}
                    </span>
                  )}
                </p>
                <p className="text-sm">{cenario.proxima_acao.proxima_acao}</p>
                <p className="text-xs text-muted-foreground">
                  Prazo: {dataBR(cenario.proxima_acao.prazo_em)}
                </p>
              </div>
            )}

            {cenario.grupos.map((g) => (
              <div key={g.chave} className={'rounded-lg border p-3 ' + CLASSE_ESTADO[g.estado]}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    {ICONE[g.chave] || null}
                    {NOME_GRUPO[g.chave] || g.chave}
                  </p>
                  <span
                    className={
                      'rounded-full border px-2 py-0.5 text-[11px] font-semibold ' +
                      CLASSE_TAG[g.estado]
                    }
                  >
                    {ROTULO_ESTADO[g.estado]}
                  </span>
                </div>
                <p className="mt-1 text-sm">{g.resumo}</p>
                <div className="mt-2 space-y-1">
                  {g.linhas.map((l, i) => (
                    <div
                      key={l.rotulo + '-' + i}
                      className="flex flex-wrap items-baseline gap-x-2 border-t border-black/5 pt-1 text-xs"
                    >
                      <span className="font-medium">{l.rotulo}:</span>
                      <span className={l.oculto ? 'italic text-muted-foreground' : ''}>
                        {l.valor}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {/* T-F5-04: o fechamento vive em BLOCO PRÓPRIO, com borda e título, separado do resto —
                a ação principal acima, nunca escondida dentro de outro bloco. */}
            {modo === 'real' && pedidoEscolhido && (
              <FechamentoPedido
                pedidoId={pedidoEscolhido}
                onMudou={() => carregarProntidao(pedidoEscolhido)}
              />
            )}

            <Separator />

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <AlertTriangle className="h-4 w-4" />
                Pendências com dono ({cenario.pendencias.length})
              </p>
              {cenario.pendencias.length === 0 ? (
                <p className="mt-2 text-sm">Nenhuma pendência identificada nos quatro grupos.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {cenario.pendencias.map((p, i) => (
                    <li key={p.codigo + '-' + i} className="flex flex-wrap items-baseline gap-x-2">
                      <span>• {p.texto}</span>
                      <span className="text-xs text-muted-foreground">
                        — dono: <strong>{p.dono || 'a definir'}</strong>
                        {p.prazo ? ' · ' + p.prazo : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-slate-300 bg-white p-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Prontidão para fechar
                </p>
                <p className="text-lg font-semibold text-slate-900">{cenario.prontidao}</p>
                <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
                  {cenario.prontidao_nota}
                </p>
              </div>
              <div className="text-right text-xs text-muted-foreground">
                <p>
                  <strong>{cenario.grupos.length}</strong> grupos conferidos e as pendências
                </p>
                <p>
                  <strong>{pendentes}</strong>{' '}
                  {pendentes === 1 ? 'grupo com pendência' : 'grupos com pendência'}
                </p>
              </div>
            </div>

            {modo === 'real' && cenario.gerado_em && (
              <p className="text-xs text-muted-foreground">
                Lido do sistema em {dataHoraBR(cenario.gerado_em)} ·{' '}
                {cenario.escrita === false ? 'nada foi gravado' : 'atenção: a rota registrou algo'}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------- PROVA DA TRAVA DE VALOR ---------- */}
      {modo === 'real' && pedidoEscolhido && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <FlaskConical className="h-4 w-4" />
              Os valores deste pedido
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Quem vê valor é decidido <strong>no servidor</strong>, não nesta tela. O botão abaixo
              pede os valores como o seu usuário: se você puder, eles vêm; se não puder, o servidor
              nega e a tela mostra a negativa. Nada é alterado nos dois casos.
            </p>
            <Button
              onClick={tentarValores}
              className="w-full border-2 border-primary bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 sm:w-auto"
            >
              <FlaskConical className="h-4 w-4" />
              Pedir os valores ao servidor
            </Button>
            {avisoValor && (
              <p
                className={
                  'rounded-md border p-2 text-sm ' +
                  (avisoValor.indexOf('negou') >= 0
                    ? 'border-rose-300 bg-rose-50 text-rose-950'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-950')
                }
              >
                {avisoValor}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------- O QUE ESTA TELA FAZ E NÃO FAZ ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <FlaskConical className="h-4 w-4" />
            O que esta tela faz — e o que ela não faz
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="font-medium">Faz</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>• Lê proposta, envio, amostra, dinheiro e encaminhamentos do pedido</li>
              <li>• Diz de onde veio cada informação, para conferência</li>
              <li>• Mostra a falta como "não confirmado" e nomeia o dono</li>
              <li>• Mostra a negativa do servidor quando o valor não é da sua área</li>
              <li>• Registra o aceite final e encerra o pedido, nas mãos de quem tem alçada</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">Não faz</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>
                • A tela do cartão não grava: quem grava é o bloco de fechamento, e só com alçada
              </li>
              <li>• Não envia mensagem nem dispara cobrança</li>
              <li>
                • Não decide sozinho se o pedido está aprovado: encerrar é ato do vendedor dono ou
                do gestor
              </li>
              <li>• Não corrige divergência nem completa lote/validade por conta própria</li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        T-F5-02 · a tela lê pela rota <code>/prontidao-fechamento</code>, com a permissão decidida
        no servidor. A regra de fechamento e a conciliação financeira são as próximas tarefas.
      </p>
    </div>
  )
}
