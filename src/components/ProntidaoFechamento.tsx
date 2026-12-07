/* T-F5-01 (SPEC-5-001) — CARTÃO DE PRONTIDÃO DE FECHAMENTO, EM DOIS EXEMPLOS FICTÍCIOS.

   Para que serve: mostrar, numa tela só, o que já está comprovado e o que FALTA para uma
   oportunidade poder ser fechada — proposta e envio, aceite final, amostra e dinheiro,
   recebimento pelas áreas pertinentes e pendências com dono.

   REGRAS QUE ESTA TELA CUMPRE (SPEC-5-001):
     • É de CONSULTA. Não cria, não altera, não encerra registro e não dispara mensagem.
       Por isso este arquivo não importa o cliente do banco: não existe nenhuma chamada de escrita
       aqui, nem leitura de dado real.
     • O que não tem comprovação aparece como "não confirmado" / "não informado". Estado
       desconhecido NUNCA vira "regular" (lição do champion: ausência de evidência não é aprovação).
     • Nada de semáforo de aprovação: enquanto a regra de fechamento não estiver definida com o
       Fábio (T-F5-04), a prontidão é sempre "a confirmar" e a tela informa, não prescreve.
     • Os dois cenários são INVENTADOS e estão rotulados como tal. Não simular dado real nem
       chamar isso de integração.

   Cenário A — pedido novo: falta o aceite final e falta o responsável de uma área.
   Cenário B — pagamento divergente: mostra a pendência, sem dizer que está conciliado.
*/

import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Building2,
  FileText,
  FlaskConical,
  HandCoins,
  Info,
  ListChecks,
} from 'lucide-react'

type Estado = 'comprovado' | 'pendente' | 'divergente'

interface Linha {
  rotulo: string
  valor: string
  estado: Estado
}

interface Grupo {
  chave: string
  titulo: string
  icone: ReactNode
  estado: Estado
  resumo: string
  linhas: Linha[]
}

interface Pendencia {
  texto: string
  dono: string
  prazo: string
}

interface Cenario {
  chave: 'A' | 'B'
  rotulo: string
  titulo: string
  oportunidade: string
  cliente: string
  grupos: Grupo[]
  pendencias: Pendencia[]
  prontidao: string
  prontidaoNota: string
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

/* ------------------------------------------------------------------ CENÁRIO A (fictício) */
const CENARIO_A: Cenario = {
  chave: 'A',
  rotulo: 'Exemplo A — pedido novo',
  titulo: 'Pedido novo: falta o aceite final e o responsável de uma área',
  oportunidade: 'OPORT-9001',
  cliente: 'Cliente Exemplo A (fictício)',
  grupos: [
    {
      chave: 'proposta',
      titulo: 'Proposta e envio',
      icone: <FileText className="h-4 w-4" />,
      estado: 'comprovado',
      resumo: 'Proposta revisada e envio registrado com confirmação de recebimento.',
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
      titulo: 'Aceite final',
      icone: <BadgeCheck className="h-4 w-4" />,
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
      titulo: 'Amostra e dinheiro',
      icone: <HandCoins className="h-4 w-4" />,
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
      titulo: 'Áreas que precisam receber',
      icone: <Building2 className="h-4 w-4" />,
      estado: 'pendente',
      resumo: 'Uma área aceitou; a outra não tem responsável definido, então não pode receber.',
      linhas: [
        {
          rotulo: 'Vendas',
          valor: 'Responsável: Marina (fictício) · aceitou em 03/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Regulatório / Qualidade',
          valor: 'Responsável: não informado — não é possível encaminhar',
          estado: 'pendente',
        },
        { rotulo: 'Demais áreas', valor: 'Não se aplicam a este pedido', estado: 'comprovado' },
      ],
    },
  ],
  pendencias: [
    {
      texto: 'Aceite final não confirmado pela cliente',
      dono: 'Vendedor do pedido',
      prazo: 'sem prazo definido',
    },
    {
      texto: 'Responsável do Regulatório / Qualidade não informado',
      dono: 'Fábio (cadastro das áreas)',
      prazo: 'impede o encaminhamento a essa área',
    },
  ],
  prontidao: 'a confirmar',
  prontidaoNota:
    'Duas pendências impedem afirmar que o pedido está pronto para fechar. O sistema não decide isso sozinho.',
}

/* ------------------------------------------------------------------ CENÁRIO B (fictício) */
const CENARIO_B: Cenario = {
  chave: 'B',
  rotulo: 'Exemplo B — pagamento divergente',
  titulo: 'Pagamento divergente: recebido menos do que o cobrado',
  oportunidade: 'OPORT-9002',
  cliente: 'Cliente Exemplo B (fictício)',
  grupos: [
    {
      chave: 'proposta',
      titulo: 'Proposta e envio',
      icone: <FileText className="h-4 w-4" />,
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
      titulo: 'Aceite final',
      icone: <BadgeCheck className="h-4 w-4" />,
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
      titulo: 'Amostra e dinheiro',
      icone: <HandCoins className="h-4 w-4" />,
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
      titulo: 'Áreas que precisam receber',
      icone: <Building2 className="h-4 w-4" />,
      estado: 'comprovado',
      resumo: 'As duas áreas deste pedido têm responsável e aceitaram o pacote.',
      linhas: [
        {
          rotulo: 'Financeiro',
          valor: 'Responsável: Cláudia (fictício) · aceitou em 04/12/2026',
          estado: 'comprovado',
        },
        {
          rotulo: 'Produção',
          valor: 'Responsável: Renato (fictício) · aceitou em 05/12/2026',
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
    },
  ],
  prontidao: 'a confirmar — não conciliado',
  prontidaoNota:
    'Com o valor divergente, o pedido espera: o sistema mostra a pendência com dono e nunca corrige o valor por conta própria.',
}

const CENARIOS: Cenario[] = [CENARIO_A, CENARIO_B]

interface ProntidaoFechamentoProps {
  onVoltar: () => void
}

export default function ProntidaoFechamento({ onVoltar }: ProntidaoFechamentoProps) {
  const [chave, setChave] = useState<'A' | 'B'>('A')
  const cenario = CENARIOS.find((c) => c.chave === chave) || CENARIO_A
  const pendentes = cenario.grupos.filter((g) => g.estado !== 'comprovado').length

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
        <Button variant="outline" onClick={onVoltar}>
          <ArrowLeft className="mr-1 h-4 w-4" />
          Voltar
        </Button>
      </div>

      {/* ---------- AVISO: EXEMPLOS FICTÍCIOS ---------- */}
      <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
        <Info className="mt-0.5 h-4 w-4 text-amber-700" />
        <div className="text-sm text-amber-950">
          <p className="font-medium">Dois exemplos fictícios, nada de dados reais</p>
          <p>
            Os números, nomes e valores desta tela são inventados para você conferir o formato. A
            tela não lê nem grava nada do sistema — nenhum dado real seu aparece aqui; a ligação com
            o sistema é a tarefa seguinte (T-F5-02) e só acontece com a sua aprovação.
          </p>
        </div>
      </div>

      {/* ---------- ESCOLHA DO EXEMPLO (bloco próprio, com legenda) ---------- */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListChecks className="h-4 w-4" />
            Exemplos para conferir
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Escolha um exemplo por vez. Trocar de exemplo não altera nada — não existe botão nesta
            tela que grave dado.
          </p>
          <div className="flex flex-wrap gap-2">
            {CENARIOS.map((c) => (
              <Button
                key={c.chave}
                variant={c.chave === chave ? 'default' : 'outline'}
                size="sm"
                aria-pressed={c.chave === chave}
                onClick={() => setChave(c.chave)}
              >
                {c.rotulo}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ---------- CARTÃO DE PRONTIDÃO ---------- */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">{cenario.titulo}</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {cenario.oportunidade} · {cenario.cliente}
              </p>
            </div>
            <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-800">
              Exemplo fictício
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* resumo dos cinco grupos */}
          {cenario.grupos.map((g) => (
            <div key={g.chave} className={'rounded-lg border p-3 ' + CLASSE_ESTADO[g.estado]}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  {g.icone}
                  {g.titulo}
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
                {g.linhas.map((l) => (
                  <div
                    key={l.rotulo}
                    className="flex flex-wrap items-baseline gap-x-2 border-t border-black/5 pt-1 text-xs"
                  >
                    <span className="font-medium">{l.rotulo}:</span>
                    <span>{l.valor}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <Separator />

          {/* pendências nomeadas com dono */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <AlertTriangle className="h-4 w-4" />
              Pendências com dono ({cenario.pendencias.length})
            </p>
            <ul className="mt-2 space-y-1 text-sm">
              {cenario.pendencias.map((p) => (
                <li key={p.texto} className="flex flex-wrap items-baseline gap-x-2">
                  <span>• {p.texto}</span>
                  <span className="text-xs text-muted-foreground">
                    — dono: <strong>{p.dono}</strong> · {p.prazo}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* prontidão */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-slate-300 bg-white p-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Prontidão para fechar
              </p>
              <p className="text-lg font-semibold text-slate-900">{cenario.prontidao}</p>
              <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
                {cenario.prontidaoNota}
              </p>
            </div>
            <div className="text-right text-xs text-muted-foreground">
              <p>
                <strong>{cenario.grupos.length - pendentes}</strong> de {cenario.grupos.length}{' '}
                grupos comprovados
              </p>
              <p>
                <strong>{pendentes}</strong>{' '}
                {pendentes === 1 ? 'grupo pendente' : 'grupos pendentes'}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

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
              <li>• Mostra os cinco grupos e o que falta em cada um</li>
              <li>• Nomeia a pendência e o dono de cada falta</li>
              <li>• Diz "não confirmado" quando não há comprovação</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">Não faz</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>• Não fecha, não altera e não apaga nenhum registro</li>
              <li>• Não envia mensagem nem dispara cobrança</li>
              <li>• Não decide se o pedido está aprovado — isso é da T-F5-04</li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        T-F5-01 · exemplo de demonstração, sem ligação com os dados do sistema. A leitura das
        informações reais é a próxima tarefa (T-F5-02), só depois do seu aceite desta.
      </p>
    </div>
  )
}
