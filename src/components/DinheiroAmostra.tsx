/* T-F4-004 (SPEC-4-002) — DINHEIRO DESTA AMOSTRA.
   Onde vive: dentro do cartão da oportunidade, na Fila, logo abaixo do bloco de amostras — quem
   olha o follow-up é quem cobra o pagamento.

   AS DECISÕES DO CHAMPION (30/11/2026), que esta tela só reflete:
     1. FORMAS DE PAGAMENTO: PIX · BOLETO · CARTÃO DE CRÉDITO. NUNCA dinheiro.
     2. O BOLETO É GERADO NO SITE DO BANCO — o sistema NÃO gera boleto (confirmado por ele).
        O vendedor registra o vencimento/linha e marca o envio ao cliente; o GESTOR confere o
        extrato bancário e REGISTRA o pagamento.
     3. PIX e cartão: o PRÓPRIO VENDEDOR confirma. O comprovante é OPCIONAL.
     4. DIVERGÊNCIA: O PEDIDO ESPERA. Valor diferente abre pendência com dono e prazo.
     5. O DESCONTO É REGISTRADO NO SISTEMA e aplicado NO FECHAMENTO.
     6. PAGAMENTO CONFIRMADO LIBERA O ENVIO DA AMOSTRA.

   O QUE ELA NÃO FAZ: NÃO GERA O BOLETO (ele nasce no site do Banco). Também não envia nada ao
   cliente, não negocia, não fecha pedido e não altera o documento da proposta.

   LIÇÕES QUE ESTÃO APLICADAS AQUI:
     • Ação em bloco próprio, com título e legenda de uma linha dizendo o que cada botão faz.
     • Botão que o usuário não pode usar aparece DESABILITADO com o motivo, nunca sumindo.
     • A lista que cresce tem altura máxima e rolagem própria, para não empurrar as ações.
     • Falha de leitura APARECE com "Tentar de novo" — nunca vira "nenhum registro". */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  Clock,
  FileCheck,
  RefreshCw,
  ShieldAlert,
  Undo2,
  Wallet,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface Movimento {
  record_id: string
  movimento_id: string
  tipo: string
  valor: number
  valor_cobrado: number
  divergencia: number
  forma: string
  data_pagamento: string
  dono_pendencia: string
  prazo_em: string
  motivo: string
  registrado_por: string
  registrado_em: string
  estado_anterior: string
  estado_novo: string
  tem_comprovante: boolean
  comprovante_ref: string
}

interface CobrancaDinheiro {
  record_id: string
  cobranca_id: string
  proposta_id: string
  pedido_id: string
  cliente_nome: string
  rodada: number
  valor: number
  valor_pago: number
  estado: string
  causa_isencao: string
  regra_aplicada: string
  dono_pendencia: string
  prazo_em: string
  pagamento_em: string
  forma_pagamento: string
  confirmado_por: string
  tem_comprovante: boolean
  internacional: boolean
  frete_valor: number
  reembolso_previsto: boolean
  reembolso_forma: string
  divergencia: number
  boleto_emitido_em: string
  boleto_vencimento: string
  boleto_linha: string
  boleto_emitido_por: string
  boleto_enviado_em: string
  envio_liberado: boolean
  envio_liberado_em: string
}

interface Pode {
  confirmar: boolean
  abrir_pendencia: boolean
  resolver_pendencia: boolean
  conciliar: boolean
  credito: boolean
  reembolso: boolean
  confirmar_boleto: boolean
  emitir_boleto: boolean
}

interface Dados {
  cobranca: CobrancaDinheiro
  movimentos: Movimento[]
  pode: Pode
  eu_sou_confirmador: boolean
}

const ESTADO_TEXTO: Record<string, string> = {
  observada: 'Cobrada, pagamento não confirmado',
  confirmada: 'Pagamento confirmado',
  pendente: 'Em pendência — o pedido espera',
  creditada: 'Creditada como desconto',
  reembolsada: 'Reembolsada como desconto',
}

const TIPO_TEXTO: Record<string, string> = {
  pagamento: 'Pagamento registrado',
  boleto: 'Boleto registrado',
  pendencia: 'Pendência aberta',
  resolucao: 'Pendência resolvida',
  credito: 'Crédito registrado',
  reembolso: 'Reembolso registrado',
}

function moeda(v: number) {
  return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function dataBR(iso: string) {
  if (!iso) return ''
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toLocaleDateString('pt-BR')
}

function hojeISO() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

interface Props {
  /** id do registro da cobrança em `cobrancas` (não o número) */
  cobrancaRecordId: string
  cobrancaNumero: string
  onAtualizar?: () => void
}

export default function DinheiroAmostra({ cobrancaRecordId, cobrancaNumero, onAtualizar }: Props) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  // formulário de pagamento
  const [pagAberto, setPagAberto] = useState(false)
  const [valorPago, setValorPago] = useState('')
  const [forma, setForma] = useState('pix')
  const [dataPag, setDataPag] = useState(hojeISO())
  const [comprovanteRef, setComprovanteRef] = useState('')
  const [temComprovante, setTemComprovante] = useState(false)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [motivoPag, setMotivoPag] = useState('')
  const [erroPag, setErroPag] = useState('')
  const [salvando, setSalvando] = useState(false)

  // pendência
  const [pendAberta, setPendAberta] = useState<'abrir' | 'resolver' | ''>('')
  const [motivoPend, setMotivoPend] = useState('')
  const [erroPend, setErroPend] = useState('')

  // crédito / reembolso
  const [credAberto, setCredAberto] = useState<'credito' | 'reembolso' | ''>('')
  const [motivoCred, setMotivoCred] = useState('')
  const [erroCred, setErroCred] = useState('')

  // boleto (gerado no site do Banco; aqui se registra vencimento, linha e envio)
  const [bolAberto, setBolAberto] = useState(false)
  const [vencimento, setVencimento] = useState('')
  const [linhaDigitavel, setLinhaDigitavel] = useState('')
  const [boletoEnviado, setBoletoEnviado] = useState(false)
  const [erroBol, setErroBol] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const r = await pb.send<Dados>(
        `/cobranca-dinheiro?cobranca=${encodeURIComponent(cobrancaRecordId)}`,
        { method: 'GET' },
      )
      setDados(r)
    } catch (e) {
      setErro(
        (e as { message?: string })?.message || 'Não foi possível ler o dinheiro desta cobrança.',
      )
    } finally {
      setCarregando(false)
    }
  }, [cobrancaRecordId])

  useEffect(() => {
    carregar()
  }, [carregar])

  function abrirPagamento() {
    if (!dados) return
    setValorPago(dados.cobranca.valor ? String(dados.cobranca.valor) : '')
    setForma(dados.cobranca.forma_pagamento || 'pix')
    setDataPag(dados.cobranca.pagamento_em ? dados.cobranca.pagamento_em.slice(0, 10) : hojeISO())
    setComprovanteRef('')
    setTemComprovante(false)
    setArquivo(null)
    setMotivoPag('')
    setErroPag('')
    setPagAberto(true)
  }

  async function confirmarPagamento() {
    if (!dados) return
    setErroPag('')
    const v = Number(valorPago)
    if (isNaN(v) || v < 0) {
      setErroPag('Informe quanto entrou, em reais.')
      return
    }
    if (!forma) {
      setErroPag('Diga como o cliente pagou.')
      return
    }
    const divergencia = Math.abs(v - dados.cobranca.valor) > 0.005
    if (divergencia && motivoPag.trim().length < 10) {
      setErroPag(
        `O valor que entrou (${moeda(v)}) não bate com o cobrado (${moeda(
          dados.cobranca.valor,
        )}). Isso abre uma pendência — escreva o motivo, com pelo menos 10 caracteres.`,
      )
      return
    }
    setSalvando(true)
    try {
      const base: Record<string, string> = {
        cobranca: cobrancaRecordId,
        valor: String(v),
        forma,
        data_pagamento: dataPag,
        comprovante_ref: comprovanteRef.trim(),
        motivo: motivoPag.trim(),
      }
      let resposta: { mensagem?: string; estado?: string; divergencia?: number }
      if (temComprovante || arquivo) {
        const fd = new FormData()
        for (const k of Object.keys(base)) fd.append(k, base[k])
        if (arquivo) fd.append('comprovante', arquivo)
        resposta = await pb.send('/cobranca/confirmar-pagamento', { method: 'POST', body: fd })
      } else {
        resposta = await pb.send('/cobranca/confirmar-pagamento', { method: 'POST', body: base })
      }
      setPagAberto(false)
      await carregar()
      onAtualizar?.()
      toast({
        title:
          resposta.estado === 'confirmada'
            ? 'Pagamento confirmado'
            : 'Pagamento registrado com pendência',
        description: resposta.mensagem,
        variant: resposta.estado === 'confirmada' ? undefined : 'destructive',
      })
    } catch (e) {
      setErroPag((e as { message?: string })?.message || 'O pagamento não foi registrado.')
    } finally {
      setSalvando(false)
    }
  }

  async function registrarPendencia(acao: 'abrir' | 'resolver') {
    if (!dados) return
    setErroPend('')
    if (motivoPend.trim().length < 10) {
      setErroPend('Escreva o motivo, com pelo menos 10 caracteres.')
      return
    }
    setSalvando(true)
    try {
      const r = await pb.send<{ mensagem?: string }>('/cobranca/pendencia', {
        method: 'POST',
        body: { cobranca: cobrancaRecordId, acao, motivo: motivoPend.trim() },
      })
      setPendAberta('')
      setMotivoPend('')
      await carregar()
      onAtualizar?.()
      toast({ title: 'Registrado', description: r.mensagem })
    } catch (e) {
      setErroPend((e as { message?: string })?.message || 'Não foi possível registrar.')
    } finally {
      setSalvando(false)
    }
  }

  async function registrarCredito(tipo: 'credito' | 'reembolso') {
    if (!dados) return
    setErroCred('')
    if (motivoCred.trim().length < 10) {
      setErroCred('Escreva o motivo, com pelo menos 10 caracteres.')
      return
    }
    setSalvando(true)
    try {
      const r = await pb.send<{ mensagem?: string }>('/cobranca/credito-reembolso', {
        method: 'POST',
        body: { cobranca: cobrancaRecordId, tipo, motivo: motivoCred.trim() },
      })
      setCredAberto('')
      setMotivoCred('')
      await carregar()
      onAtualizar?.()
      toast({ title: 'Registrado', description: r.mensagem })
    } catch (e) {
      setErroCred((e as { message?: string })?.message || 'Não foi possível registrar.')
    } finally {
      setSalvando(false)
    }
  }

  async function registrarBoleto() {
    setErroBol('')
    setSalvando(true)
    try {
      const r = await pb.send<{ mensagem?: string }>('/cobranca/emitir-boleto', {
        method: 'POST',
        body: {
          cobranca: cobrancaRecordId,
          vencimento,
          linha: linhaDigitavel.trim(),
          enviado: boletoEnviado,
        },
      })
      setBolAberto(false)
      setVencimento('')
      setLinhaDigitavel('')
      setBoletoEnviado(false)
      await carregar()
      onAtualizar?.()
      toast({ title: 'Boleto registrado', description: r.mensagem })
    } catch (e) {
      setErroBol((e as { message?: string })?.message || 'O boleto não foi registrado.')
    } finally {
      setSalvando(false)
    }
  }

  if (carregando && !dados) {
    return <p className="text-xs text-muted-foreground">Carregando o dinheiro desta amostra...</p>
  }
  if (erro) {
    return (
      <div className="mt-2 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
        <strong>Não consegui ler o dinheiro desta amostra.</strong> {erro}
        <button type="button" className="ml-1 underline" onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    )
  }
  if (!dados) return null

  const c = dados.cobranca
  const pode = dados.pode

  const semCobranca = c.valor <= 0
  const jaConfirmado =
    c.estado === 'confirmada' || c.estado === 'creditada' || c.estado === 'reembolsada'
  const emPendencia = c.estado === 'pendente'
  const podeReembolsar =
    !salvando &&
    c.estado !== 'reembolsada' &&
    (c.estado === 'confirmada' || c.estado === 'creditada') &&
    pode.reembolso

  function motivoBotao(permitido: boolean, texto: string) {
    return permitido ? undefined : texto
  }

  return (
    <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50/40 p-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <p className="flex items-center gap-1 text-xs font-semibold text-emerald-900">
          <Wallet className="h-3 w-3" />
          Dinheiro desta amostra — {cobrancaNumero}
        </p>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1 text-[11px]"
          onClick={carregar}
          disabled={carregando}
        >
          <RefreshCw className={`mr-1 h-3 w-3 ${carregando ? 'animate-spin' : ''}`} />
          Atualizar
        </Button>
      </div>

      {/* ---------- resumo em uma frase ---------- */}
      <div className="mt-1 rounded border bg-white/80 p-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
          <span className="font-semibold">{moeda(c.valor)}</span>
          <span className="text-muted-foreground">cobrados na rodada {c.rodada}</span>
          <span
            className={
              emPendencia
                ? 'font-medium text-amber-800'
                : jaConfirmado
                  ? 'font-medium text-emerald-800'
                  : 'font-medium text-neutral-700'
            }
          >
            · {ESTADO_TEXTO[c.estado] || c.estado}
          </span>
          {c.valor_pago > 0 && (
            <span className="text-muted-foreground">
              · entraram {moeda(c.valor_pago)}
              {c.pagamento_em ? ` em ${dataBR(c.pagamento_em)}` : ''}
              {c.confirmado_por ? ` (${c.confirmado_por})` : ''}
            </span>
          )}
        </div>

        {semCobranca && (
          <p className="mt-1 flex items-start gap-1 text-[11px] text-emerald-800">
            <BadgeCheck className="mt-0.5 h-3 w-3 shrink-0" />
            Esta amostra não foi cobrada ({c.causa_isencao || 'cortesia'}) — não há pagamento a
            confirmar.
          </p>
        )}

        {c.internacional && (
          <p className="mt-1 text-[11px] text-neutral-700">
            Frete internacional à parte
            {c.frete_valor > 0 ? `: ${moeda(c.frete_valor)}` : ' (informado pelo despachante)'}. O
            frete não entra no valor da amostra nem no reembolso — o sistema registra, não calcula.
          </p>
        )}

        {emPendencia && (
          <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
            <p className="flex items-start gap-1 font-medium">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              O pedido está esperando: entraram {moeda(c.valor_pago)} de {moeda(c.valor)}
              {Math.abs(c.divergencia) > 0.005
                ? ` (diferença de ${moeda(Math.abs(c.divergencia))})`
                : ''}
              .
            </p>
            <p className="mt-0.5">
              Dono da pendência: <strong>{c.dono_pendencia || '—'}</strong>
              {c.prazo_em ? ` · prazo ${dataBR(c.prazo_em)}` : ''}. Enquanto ela não fechar, a
              produção não começa.
            </p>
          </div>
        )}

        {c.estado === 'confirmada' || c.envio_liberado ? (
          <p className="mt-1 flex items-start gap-1 text-[11px] text-emerald-800">
            <BadgeCheck className="mt-0.5 h-3 w-3 shrink-0" />
            Pagamento confirmado — <strong>o envio da amostra está liberado</strong>.
          </p>
        ) : (
          <p className="mt-1 flex items-start gap-1 text-[11px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            O envio da amostra fica retido até o pagamento ser confirmado.
          </p>
        )}

        {c.boleto_emitido_em && (
          <p className="mt-1 text-[11px] text-neutral-700">
            Boleto registrado {c.boleto_emitido_por ? `por ${c.boleto_emitido_por}` : ''} em{' '}
            {dataBR(c.boleto_emitido_em)}
            {c.boleto_vencimento ? ` · vencimento ${dataBR(c.boleto_vencimento)}` : ''}
            {c.boleto_enviado_em
              ? ` · enviado ao cliente em ${dataBR(c.boleto_enviado_em)}`
              : ' · ainda não registrado como enviado ao cliente'}
            .
          </p>
        )}

        {c.reembolso_previsto && (
          <p className="mt-1 flex items-start gap-1 text-[11px] text-emerald-800">
            <Undo2 className="mt-0.5 h-3 w-3 shrink-0" />
            Os {moeda(c.valor)} voltam como <strong>desconto no valor do projeto</strong>, aplicado
            no fechamento — o documento enviado ao cliente não é reescrito.
          </p>
        )}
      </div>

      {/* ---------- AÇÕES ---------- */}
      <div className="mt-2 rounded border border-emerald-300 bg-white p-2">
        <p className="text-xs font-semibold text-emerald-900">Ações do dinheiro</p>
        <p className="mb-1 text-[11px] text-muted-foreground">
          Registrar boleto · confirmar pagamento · abrir ou resolver pendência · registrar
          reembolso.
        </p>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={abrirPagamento}
            disabled={salvando || semCobranca || jaConfirmado || !pode.confirmar}
            title={motivoBotao(
              !semCobranca && !jaConfirmado && pode.confirmar,
              semCobranca
                ? 'Esta amostra foi cortesia — não há pagamento a confirmar.'
                : jaConfirmado
                  ? 'O pagamento já foi confirmado. Se o valor mudou, abra uma pendência.'
                  : 'Só vendedor, gestor ou admin confirmam o pagamento.',
            )}
          >
            <Banknote className="mr-1 h-3 w-3" />
            {jaConfirmado ? 'Pagamento confirmado' : 'Confirmar pagamento'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              setBolAberto(true)
              setErroBol('')
              setLinhaDigitavel(c.boleto_linha || '')
              setVencimento(c.boleto_vencimento ? c.boleto_vencimento.slice(0, 10) : '')
              setBoletoEnviado(!!c.boleto_enviado_em)
            }}
            disabled={salvando || semCobranca || jaConfirmado || !(pode.emitir_boleto ?? false)}
            title={motivoBotao(
              !semCobranca && !jaConfirmado && (pode.emitir_boleto ?? false),
              semCobranca
                ? 'Amostra sem cobrança não tem boleto.'
                : jaConfirmado
                  ? 'O pagamento já foi confirmado.'
                  : 'Você só registra boleto das suas próprias propostas.',
            )}
          >
            <FileCheck className="mr-1 h-3 w-3" />
            {c.boleto_emitido_em ? 'Atualizar boleto' : 'Registrar boleto'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              setPendAberta('abrir')
              setMotivoPend('')
              setErroPend('')
            }}
            disabled={salvando || emPendencia || semCobranca || !pode.abrir_pendencia}
            title={motivoBotao(
              !emPendencia && !semCobranca && pode.abrir_pendencia,
              semCobranca
                ? 'Amostra sem cobrança não tem pendência de pagamento.'
                : emPendencia
                  ? 'Esta cobrança já está em pendência — resolva a que existe.'
                  : 'Só vendedor, gestor ou admin abrem pendência.',
            )}
          >
            <ShieldAlert className="mr-1 h-3 w-3" />
            Abrir pendência
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              setPendAberta('resolver')
              setMotivoPend('')
              setErroPend('')
            }}
            disabled={salvando || !emPendencia || !pode.resolver_pendencia}
            title={motivoBotao(
              emPendencia && pode.resolver_pendencia,
              emPendencia
                ? 'Resolver pendência exige gestor comercial ou admin.'
                : 'Só há pendência a resolver quando a cobrança está em pendência.',
            )}
          >
            <BadgeCheck className="mr-1 h-3 w-3" />
            Resolver pendência
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              setCredAberto('reembolso')
              setMotivoCred('')
              setErroCred('')
            }}
            disabled={!podeReembolsar}
            title={motivoBotao(
              podeReembolsar,
              c.estado === 'reembolsada'
                ? 'Esta cobrança já foi reembolsada.'
                : c.estado === 'confirmada' || c.estado === 'creditada'
                  ? 'Registrar reembolso exige admin.'
                  : 'Só se reembolsa com o pagamento confirmado — confirme o pagamento primeiro.',
            )}
          >
            <Undo2 className="mr-1 h-3 w-3" />
            {c.estado === 'reembolsada' ? 'Reembolsada' : 'Registrar reembolso'}
          </Button>
        </div>

        <p className="mt-1 text-[11px] text-muted-foreground">
          PIX e cartão o vendedor confirma; <strong>boleto quem registra é o gestor</strong>, que
          confere o extrato. Divergência de valor não ajusta nada: abre pendência com dono e prazo,
          e o pedido espera.
        </p>

        {/* ---- formulário: confirmar pagamento ---- */}
        {pagAberto && (
          <div className="mt-2 rounded border border-emerald-300 bg-emerald-50 p-2">
            <p className="text-xs font-medium">Confirmar o pagamento desta amostra</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              <div>
                <Label className="text-[11px]">Quanto entrou (R$)</Label>
                <Input
                  type="number"
                  value={valorPago}
                  onChange={(e) => setValorPago(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
              <div>
                <Label className="text-[11px]">Como pagou</Label>
                <Select value={forma} onValueChange={setForma}>
                  <SelectTrigger className="h-7 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pix">PIX</SelectItem>
                    <SelectItem value="cartao_credito">Cartão de crédito</SelectItem>
                    <SelectItem value="boleto">Boleto (o gestor confirma no extrato)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-[11px]">Data do pagamento</Label>
                <Input
                  type="date"
                  value={dataPag}
                  onChange={(e) => setDataPag(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
            </div>

            <div className="mt-1">
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={temComprovante}
                  onCheckedChange={(v) => {
                    setTemComprovante(!!v)
                    if (!v) setArquivo(null)
                  }}
                />
                <Label className="text-[11px]">Tenho o comprovante (opcional)</Label>
              </div>
              {temComprovante && (
                <div className="mt-1 grid gap-1">
                  <Input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.heic"
                    onChange={(e) => setArquivo(e.target.files?.[0] || null)}
                    className="h-7 text-xs"
                  />
                  <Input
                    value={comprovanteRef}
                    onChange={(e) => setComprovanteRef(e.target.value)}
                    placeholder="Ou a referência (ex.: comprovante Pix 12345)"
                    className="h-7 text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Não é obrigatório. Fica guardado junto do pagamento, não do cliente.
                  </p>
                </div>
              )}
            </div>

            {Math.abs(Number(valorPago || 0) - c.valor) > 0.005 && (
              <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-1">
                <Label className="text-[11px] text-amber-900">
                  O valor não bate — diga por quê (obrigatório na divergência)
                </Label>
                <Textarea
                  rows={2}
                  value={motivoPag}
                  onChange={(e) => setMotivoPag(e.target.value)}
                  placeholder="Ex.: cliente pagou a menos por desconto acertado com o gestor"
                  className="text-xs"
                />
                <p className="mt-0.5 text-[11px] text-amber-900">
                  Isso abre uma pendência: dono e prazo ficam registrados, e o pedido espera.
                </p>
              </div>
            )}

            {erroPag && (
              <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">{erroPag}</p>
            )}

            <div className="mt-1 flex gap-1">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={confirmarPagamento}
                disabled={salvando}
              >
                {salvando ? 'Registrando...' : 'Registrar pagamento'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setPagAberto(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {/* ---- formulário: boleto ---- */}
        {bolAberto && (
          <div className="mt-2 rounded border border-sky-300 bg-sky-50 p-2">
            <p className="text-xs font-medium">Boleto desta amostra</p>
            <p className="text-[11px] text-muted-foreground">
              <strong>O boleto é gerado no site do Banco</strong> — o sistema não gera boleto.
              Registre aqui o vencimento e a linha digitável e marque quando enviar ao cliente.
              Quando ele pagar,{' '}
              <strong>o gestor confere no extrato bancário e registra o pagamento</strong> — aí a
              amostra é liberada.
            </p>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              <div>
                <Label className="text-[11px]">Vencimento</Label>
                <Input
                  type="date"
                  value={vencimento}
                  onChange={(e) => setVencimento(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
              <div>
                <Label className="text-[11px]">Linha digitável (opcional)</Label>
                <Input
                  value={linhaDigitavel}
                  onChange={(e) => setLinhaDigitavel(e.target.value)}
                  placeholder="Cole aqui a linha do boleto"
                  className="h-7 text-xs"
                />
              </div>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Checkbox checked={boletoEnviado} onCheckedChange={(v) => setBoletoEnviado(!!v)} />
              <Label className="text-[11px]">Já enviei este boleto ao cliente</Label>
            </div>
            {erroBol && (
              <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">{erroBol}</p>
            )}
            <div className="mt-1 flex gap-1">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={registrarBoleto}
                disabled={salvando}
              >
                {salvando ? 'Registrando...' : 'Registrar boleto'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setBolAberto(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {/* ---- formulário: pendência ---- */}
        {pendAberta && (
          <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2">
            <p className="text-xs font-medium">
              {pendAberta === 'abrir' ? 'Abrir pendência' : 'Resolver pendência'}
            </p>
            <div className="mt-1">
              <Label className="text-[11px]">
                {pendAberta === 'abrir'
                  ? 'Motivo (obrigatório)'
                  : 'O que foi resolvido (obrigatório)'}
              </Label>
              <Textarea
                rows={2}
                value={motivoPend}
                onChange={(e) => setMotivoPend(e.target.value)}
                placeholder={
                  pendAberta === 'abrir'
                    ? 'Ex.: cliente pediu para pagar a diferença no fim do mês'
                    : 'Ex.: cliente pagou a diferença de R$ 50 em 02/12'
                }
                className="text-xs"
              />
            </div>
            {erroPend && (
              <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">{erroPend}</p>
            )}
            <div className="mt-1 flex gap-1">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={() => registrarPendencia(pendAberta)}
                disabled={salvando}
              >
                {salvando
                  ? 'Registrando...'
                  : pendAberta === 'abrir'
                    ? 'Abrir pendência'
                    : 'Resolver pendência'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setPendAberta('')}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {/* ---- formulário: reembolso ---- */}
        {credAberto && (
          <div className="mt-2 rounded border border-emerald-300 bg-emerald-50 p-2">
            <p className="text-xs font-medium">
              {credAberto === 'reembolso' ? 'Registrar reembolso' : 'Registrar crédito'}
            </p>
            <div className="mt-1">
              <Label className="text-[11px]">Motivo (obrigatório)</Label>
              <Textarea
                rows={2}
                value={motivoCred}
                onChange={(e) => setMotivoCred(e.target.value)}
                placeholder="Ex.: cláusula contratual de devolução da taxa de amostra"
                className="text-xs"
              />
            </div>
            {erroCred && (
              <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">{erroCred}</p>
            )}
            <div className="mt-1 flex gap-1">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={() => registrarCredito(credAberto)}
                disabled={salvando}
              >
                {salvando ? 'Registrando...' : 'Registrar'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setCredAberto('')}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* ---------- LINHA DO TEMPO ---------- */}
      <div className="mt-2 rounded border bg-white/80 p-2">
        <p className="text-xs font-medium">
          Histórico do dinheiro
          {dados.movimentos.length > 0 && (
            <span className="ml-1 font-normal text-muted-foreground">
              ({dados.movimentos.length} {dados.movimentos.length === 1 ? 'registro' : 'registros'})
            </span>
          )}
        </p>
        {dados.movimentos.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Nenhum movimento ainda: a cobrança foi registrada e o pagamento não foi confirmado.
          </p>
        ) : (
          <div className="mt-1 max-h-60 space-y-1 overflow-y-auto pr-1">
            {dados.movimentos.map((m) => (
              <div key={m.record_id} className="rounded border bg-white p-1.5 text-[11px]">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="font-medium">
                    {TIPO_TEXTO[m.tipo] || m.tipo}
                    {m.valor > 0 ? ` — ${moeda(m.valor)}` : ''}
                  </span>
                  <span className="text-muted-foreground">
                    {dataBR(m.registrado_em)}
                    {m.registrado_por ? ` · ${m.registrado_por}` : ''}
                  </span>
                </div>
                {m.estado_anterior && m.estado_novo && m.estado_anterior !== m.estado_novo && (
                  <p className="text-muted-foreground">
                    {m.estado_anterior} → {m.estado_novo}
                  </p>
                )}
                {m.tipo === 'pagamento' && (
                  <p className="text-muted-foreground">
                    {m.forma ? `via ${m.forma}` : ''}
                    {m.data_pagamento ? ` em ${dataBR(m.data_pagamento)}` : ''}
                    {Math.abs(m.divergencia) > 0.005
                      ? ` · diferença de ${moeda(Math.abs(m.divergencia))}`
                      : ' · valor confere'}
                  </p>
                )}
                {m.motivo && <p>Motivo: {m.motivo}</p>}
                {m.dono_pendencia && (
                  <p className="text-muted-foreground">
                    Dono: {m.dono_pendencia}
                    {m.prazo_em ? ` · prazo ${dataBR(m.prazo_em)}` : ''}
                  </p>
                )}
                {m.tem_comprovante && (
                  <p className="flex items-center gap-1 text-emerald-800">
                    <FileCheck className="h-3 w-3" />
                    Comprovante anexado
                  </p>
                )}
                {!m.tem_comprovante && m.comprovante_ref && (
                  <p className="text-muted-foreground">Comprovante: {m.comprovante_ref}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="mt-2 flex items-start gap-1 text-[11px] text-muted-foreground">
        <Clock className="mt-0.5 h-3 w-3 shrink-0" />
        O pagamento é por <strong>PIX, boleto ou cartão de crédito</strong> — não há pagamento em
        dinheiro. <strong>O boleto é gerado no site do Banco</strong> e aqui só se registra. PIX e
        cartão o vendedor confirma; <strong>boleto quem registra é o gestor</strong>, que confere o
        extrato. O pagamento confirmado libera o envio da amostra.
      </p>
    </div>
  )
}
