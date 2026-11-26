/* T-F4-003 (SPEC-4-002) — AMOSTRAS DESTA PROPOSTA.
   Onde vive: dentro do cartão da oportunidade, na Fila. É onde o vendedor já está olhando
   quando a proposta está esperando resposta.

   O QUE ESTA TELA FAZ, e por que assim:
     • Mostra as amostras que o documento da proposta lista, pré-preenchidas (o vendedor não
       redigita produto nenhum).
     • Registra o TESTE: aprovada (com quem aprovou e quando) ou recusada (com motivo ≥10).
       A recusa não é erro — é o cliente pedindo outra opção, e o ciclo pode repetir.
     • REGISTRA OS TRÊS FATOS que decidem a cobrança, no pedido: é cliente · visitou a fábrica ·
       lead estratégico. O champion confirmou que o VENDEDOR marca, e que a visita pode ser
       marcada DEPOIS (a cobrança nasce cobrada e vira cortesia, com histórico na Trilha).
     • Mostra a cobrança que nasce do aceite e a CAUSA de cada isenção — cliente, visita à
       fábrica, estratégia ou reposição por recusa.
     • Dá ao Fábio os dois botões que só ele pode usar: autorizar cortesia e alterar o valor.
       Para qualquer outro usuário, os botões aparecem DESABILITADOS com o motivo — não some
       sem explicação (lição de 30/10).

   A REGRA DO DINHEIRO (champion 26/11/2026), que esta tela só reflete:
     cliente não paga · não-cliente que visitou a fábrica tem cortesia · não-cliente sem visita
     paga o padrão (R$ 300) · lead estratégico pode ter cortesia só com autorização do gestor ·
     SEGUNDA AMOSTRA NUNCA É COBRADA, mesmo de outra linha.

   O QUE ELA NÃO FAZ: não envia nada ao cliente, não altera o documento da proposta, não
   registra pagamento (isso é a T-F4-004). */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  Beaker,
  Factory,
  Gift,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Wallet,
} from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface Cobranca {
  record_id: string
  cobranca_id: string
  valor: number
  valor_padrao: number
  regra_aplicada: string
  causa_isencao: string
  estado: string
  motivo: string
  autorizado_por: string
}

interface Aceite {
  record_id: string
  aceite_id: string
  rodada: number
  estado: string
  quem_aprovou: string
  retorno_em: string
  canal_retorno: string
  motivo_recusa: string
  cobrada: boolean
  causa_isencao: string
  amostra_anterior_id: string
  cobranca: Cobranca | null
}

interface ItemAmostra {
  produto_id: string
  descricao: string
  lote: string
  validade: string
  aprovada_no_documento: boolean
  aceites: Aceite[]
}

interface Dados {
  followup_id: string
  pedido_id: string
  proposta_id: string
  proposta_versao: number
  proposta_estado: string
  cliente_nome: string
  fatos: {
    eh_cliente: boolean
    visitou_fabrica: boolean
    visita_em: string
    lead_estrategico: boolean
    marcado_por: string
  }
  cortesia_autorizada: boolean
  valor_padrao: number
  eu_sou_aprovador: boolean
  itens: ItemAmostra[]
}

const CAUSA_TEXTO: Record<string, string> = {
  cliente: 'cliente da Florus — não paga amostra',
  visita_fabrica: 'não é cliente, mas visitou a fábrica — cortesia',
  estrategia: 'cortesia estratégica autorizada pelo gestor',
  reposicao_por_recusa: 'segunda amostra depois de recusa — não é cobrada',
}

function moeda(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function dataBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso.length <= 10 ? iso + 'T00:00:00' : iso.replace(' ', 'T'))
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

interface Props {
  followupRecordId: string
}

export default function AmostrasProposta({ followupRecordId }: Props) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  // formulário de aceite (abre no próprio item)
  const [aberto, setAberto] = useState<string>('')
  const [quemAprovou, setQuemAprovou] = useState('')
  const [canal, setCanal] = useState('WhatsApp')
  const [motivoRecusa, setMotivoRecusa] = useState('')
  const [erroForm, setErroForm] = useState('')
  const [salvando, setSalvando] = useState(false)

  // fatos do pedido
  const [ehCliente, setEhCliente] = useState(false)
  const [visitou, setVisitou] = useState(false)
  const [visitaEm, setVisitaEm] = useState('')
  const [estrategico, setEstrategico] = useState(false)
  const [salvandoFatos, setSalvandoFatos] = useState(false)

  // ações do aprovador
  const [acaoAberta, setAcaoAberta] = useState<{ id: string; tipo: 'cortesia' | 'valor' } | null>(
    null,
  )
  const [motivoAprov, setMotivoAprov] = useState('')
  const [novoValor, setNovoValor] = useState('')
  const [erroAprov, setErroAprov] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const r = await pb.send<Dados>(
        `/amostras-oportunidade?followup=${encodeURIComponent(followupRecordId)}`,
        { method: 'GET' },
      )
      setDados(r)
      setEhCliente(!!r.fatos.eh_cliente)
      setVisitou(!!r.fatos.visitou_fabrica)
      setVisitaEm(r.fatos.visita_em ? r.fatos.visita_em.slice(0, 10) : '')
      setEstrategico(!!r.fatos.lead_estrategico)
    } catch (e) {
      setErro(
        (e as { message?: string })?.message ||
          'Não foi possível carregar as amostras desta proposta.',
      )
    } finally {
      setCarregando(false)
    }
  }, [followupRecordId])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function salvarFatos() {
    if (!dados) return
    setSalvandoFatos(true)
    try {
      let pedidoRec = ''
      try {
        const p = await pb
          .collection('pedidos')
          .getFirstListItem(`pedido_id = "${dados.pedido_id}"`)
        pedidoRec = p.id
      } catch {
        toast({
          title: 'Pedido não encontrado',
          description: 'Recarregue a tela e tente de novo.',
          variant: 'destructive',
        })
        return
      }
      await pb.collection('pedidos').update(pedidoRec, {
        eh_cliente: ehCliente,
        visitou_fabrica: visitou,
        visita_em: visitou && visitaEm ? visitaEm : null,
        lead_estrategico: estrategico,
      })
      await carregar()
      toast({
        title: 'Dados de amostra salvos',
        description:
          'A decisão de cobrar ou não passou a usar estes dados. A mudança ficou registrada na Trilha.',
      })
    } catch (e) {
      toast({
        title: 'Não foi possível salvar',
        description: (e as { message?: string })?.message || 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setSalvandoFatos(false)
    }
  }

  function abrirForm(item: ItemAmostra) {
    setAberto(item.produto_id)
    setQuemAprovou('')
    setMotivoRecusa('')
    setCanal('WhatsApp')
    setErroForm('')
  }

  async function registrar(item: ItemAmostra, estado: 'aprovada' | 'recusada') {
    if (!dados) return
    setErroForm('')
    if (estado === 'recusada' && motivoRecusa.trim().length < 10) {
      setErroForm('Escreva por que o cliente recusou, com pelo menos 10 caracteres.')
      return
    }
    if (!quemAprovou.trim()) {
      setErroForm('Diga quem no cliente respondeu — é o que dá validade ao aceite.')
      return
    }
    setSalvando(true)
    try {
      await pb.collection('amostras_aceite').create({
        pedido_id: dados.pedido_id,
        proposta_id: dados.proposta_id,
        proposta_versao: dados.proposta_versao,
        followup_id: dados.followup_id,
        cliente_nome: dados.cliente_nome,
        produto_id: item.produto_id,
        descricao: item.descricao,
        lote: item.lote,
        validade: item.validade,
        estado,
        quem_aprovou: quemAprovou.trim(),
        retorno_em: new Date().toISOString(),
        canal_retorno: canal,
        motivo_recusa: estado === 'recusada' ? motivoRecusa.trim() : '',
      })
      setAberto('')
      await carregar()
      toast({
        title: estado === 'aprovada' ? 'Amostra aprovada' : 'Recusa registrada',
        description:
          estado === 'aprovada'
            ? 'A cobrança foi criada conforme a regra — veja a causa ao lado da amostra.'
            : 'A próxima amostra desta proposta nasce SEM cobrança, mesmo que seja de outra linha.',
      })
    } catch (e) {
      setErroForm((e as { message?: string })?.message || 'O aceite não foi registrado.')
    } finally {
      setSalvando(false)
    }
  }

  async function autorizarCortesia(aceite: Aceite) {
    if (!dados) return
    setErroAprov('')
    if (motivoAprov.trim().length < 10) {
      setErroAprov('Escreva o motivo da cortesia, com pelo menos 10 caracteres.')
      return
    }
    try {
      await pb.send('/amostra/autorizar-cortesia', {
        method: 'POST',
        body: {
          pedido_id: dados.pedido_id,
          cobranca_id: aceite.cobranca?.record_id || '',
          motivo: motivoAprov.trim(),
        },
      })
      setAcaoAberta(null)
      setMotivoAprov('')
      await carregar()
      toast({
        title: 'Cortesia autorizada',
        description: 'O motivo e a sua assinatura ficaram na Trilha.',
      })
    } catch (e) {
      setErroAprov((e as { message?: string })?.message || 'A cortesia não foi autorizada.')
    }
  }

  async function alterarValor(aceite: Aceite) {
    setErroAprov('')
    if (motivoAprov.trim().length < 10) {
      setErroAprov('Escreva o motivo da mudança de valor, com pelo menos 10 caracteres.')
      return
    }
    const v = Number(novoValor)
    if (isNaN(v) || v < 0) {
      setErroAprov('Informe um valor válido.')
      return
    }
    try {
      await pb.send('/amostra/alterar-valor', {
        method: 'POST',
        body: {
          cobranca_id: aceite.cobranca?.record_id || '',
          valor: v,
          motivo: motivoAprov.trim(),
        },
      })
      setAcaoAberta(null)
      setMotivoAprov('')
      setNovoValor('')
      await carregar()
      toast({ title: 'Valor alterado', description: 'O de→para ficou registrado na Trilha.' })
    } catch (e) {
      setErroAprov((e as { message?: string })?.message || 'O valor não foi alterado.')
    }
  }

  if (carregando && !dados) {
    return <p className="text-xs text-muted-foreground">Carregando amostras...</p>
  }
  if (erro) {
    return (
      <div className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
        <strong>Não consegui ler as amostras.</strong> {erro}
        <button type="button" className="ml-1 underline" onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    )
  }
  if (!dados) return null

  return (
    <div className="mt-2 rounded-md border bg-white/70 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs font-medium">
          <Beaker className="h-3.5 w-3.5" />
          Amostras desta proposta
        </p>
        <span className="text-[11px] text-muted-foreground">
          {dados.proposta_id} · v{dados.proposta_versao} · valor padrão {moeda(dados.valor_padrao)}
        </span>
      </div>

      {/* ---------- OS TRÊS FATOS (marcados pelo vendedor, no pedido) ---------- */}
      <div className="mt-2 rounded border bg-muted/30 p-2">
        <p className="text-[11px] font-medium">Quem é este cliente para a Florus</p>
        <p className="mb-1 text-[11px] text-muted-foreground">
          Estes três dados decidem se a amostra é cobrada. A visita pode ser marcada depois — se ela
          acontecer, a cobrança vira cortesia e o histórico fica na Trilha.
        </p>
        <div className="grid gap-1 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={ehCliente}
              onCheckedChange={(v) => setEhCliente(v === true)}
              id={'cli-' + dados.followup_id}
            />
            Já é cliente da Florus
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={visitou}
              onCheckedChange={(v) => setVisitou(v === true)}
              id={'vis-' + dados.followup_id}
            />
            Visitou a fábrica
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={estrategico}
              onCheckedChange={(v) => setEstrategico(v === true)}
              id={'est-' + dados.followup_id}
            />
            Lead estratégico
          </label>
        </div>
        {visitou && (
          <div className="mt-1 max-w-[200px]">
            <Label htmlFor={'data-visita-' + dados.followup_id} className="text-[11px]">
              Data da visita
            </Label>
            <Input
              id={'data-visita-' + dados.followup_id}
              type="date"
              value={visitaEm}
              onChange={(e) => setVisitaEm(e.target.value)}
              className="h-7 text-xs"
            />
          </div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={salvarFatos}
            disabled={salvandoFatos}
          >
            {salvandoFatos ? 'Salvando...' : 'Salvar estes dados'}
          </Button>
          <span className="text-[11px] text-muted-foreground">
            {dados.fatos.marcado_por
              ? 'último a marcar: ' + dados.fatos.marcado_por
              : 'ainda não marcado'}
          </span>
        </div>
        {ehCliente && (
          <p className="mt-1 text-[11px] text-emerald-800">
            Cliente da Florus: a amostra não é cobrada.
          </p>
        )}
        {!ehCliente && visitou && (
          <p className="mt-1 text-[11px] text-emerald-800">
            Não é cliente, mas visitou a fábrica: cortesia.
          </p>
        )}
        {!ehCliente && !visitou && (
          <p className="mt-1 text-[11px] text-amber-800">
            Não é cliente e não visitou a fábrica: a amostra é cobrada ({moeda(dados.valor_padrao)}
            ).
            {estrategico && !dados.cortesia_autorizada
              ? ' Marcar como estratégico não isenta sozinho — precisa da autorização do gestor.'
              : ''}
          </p>
        )}
        {dados.cortesia_autorizada && (
          <p className="mt-1 text-[11px] text-emerald-800">
            Cortesia estratégica já autorizada para este pedido.
          </p>
        )}
      </div>

      <Separator className="my-2" />

      {/* ---------- AS AMOSTRAS ---------- */}
      {dados.itens.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Esta proposta não lista amostras no documento.
        </p>
      ) : (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {dados.itens.map((item) => {
            const ultimo = item.aceites[0]
            const recusada = ultimo && ultimo.estado === 'recusada'
            return (
              <div key={item.produto_id || item.descricao} className="rounded border p-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium">
                    {item.descricao || 'Amostra sem descrição'}
                  </span>
                  {ultimo ? (
                    ultimo.estado === 'aprovada' ? (
                      <Badge className="bg-emerald-100 text-emerald-900">
                        <ThumbsUp className="mr-1 h-3 w-3" />
                        aprovada
                      </Badge>
                    ) : ultimo.estado === 'recusada' ? (
                      <Badge className="bg-rose-100 text-rose-900">
                        <ThumbsDown className="mr-1 h-3 w-3" />
                        recusada
                      </Badge>
                    ) : (
                      <Badge className="bg-neutral-100 text-neutral-700">enviada</Badge>
                    )
                  ) : (
                    <Badge className="bg-neutral-100 text-neutral-700">sem registro de teste</Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  ID {item.produto_id || '—'} · lote {item.lote || '—'} · validade{' '}
                  {item.validade || '—'}
                  {item.aceites.length > 0 && ' · ' + item.aceites.length + ' rodada(s)'}
                </p>

                {/* histórico de rodadas */}
                {item.aceites.map((a) => (
                  <div key={a.aceite_id} className="mt-1 rounded bg-muted/40 p-1.5 text-[11px]">
                    <span className="font-mono">{a.aceite_id}</span> · rodada {a.rodada} ·{' '}
                    {a.estado}
                    {a.quem_aprovou ? ' por ' + a.quem_aprovou : ''}
                    {a.motivo_recusa ? ' · motivo: ' + a.motivo_recusa : ''}
                    {a.cobranca && (
                      <span className="block">
                        {a.cobranca.valor > 0 ? (
                          <>
                            <Wallet className="mr-1 inline h-3 w-3" />
                            cobrança {a.cobranca.cobranca_id} de{' '}
                            <strong>{moeda(a.cobranca.valor)}</strong> ({a.cobranca.estado})
                          </>
                        ) : (
                          <>
                            <Gift className="mr-1 inline h-3 w-3" />
                            sem cobrança —{' '}
                            {CAUSA_TEXTO[a.cobranca.causa_isencao] || a.cobranca.causa_isencao}
                          </>
                        )}
                        {a.cobranca.autorizado_por &&
                          ' · autorizado por ' + a.cobranca.autorizado_por}
                      </span>
                    )}
                    {a.cobranca && a.cobranca.regra_aplicada && (
                      <span className="block text-muted-foreground">
                        {a.cobranca.regra_aplicada}
                      </span>
                    )}
                  </div>
                ))}

                {/* ações desta amostra */}
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {!ultimo && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => abrirForm(item)}
                    >
                      <BadgeCheck className="mr-1 h-3 w-3" />
                      Registrar teste
                    </Button>
                  )}
                  {recusada && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => abrirForm(item)}
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Registrar nova amostra
                    </Button>
                  )}
                  {ultimo && ultimo.estado === 'aprovada' && ultimo.cobranca && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        disabled={!dados.eu_sou_aprovador}
                        title={
                          dados.eu_sou_aprovador
                            ? 'Autoriza a cortesia mesmo sem visita à fábrica'
                            : 'Quem autoriza cortesia é o gestor comercial (Fábio). O vendedor não tem essa autorização.'
                        }
                        onClick={() => {
                          setAcaoAberta({ id: ultimo.aceite_id, tipo: 'cortesia' })
                          setMotivoAprov('')
                          setErroAprov('')
                        }}
                      >
                        <ShieldCheck className="mr-1 h-3 w-3" />
                        Autorizar cortesia
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        disabled={!dados.eu_sou_aprovador}
                        title={
                          dados.eu_sou_aprovador
                            ? 'Altera o valor para mais ou para menos, com motivo'
                            : 'Alterar o valor exige aprovação do gestor comercial (Fábio).'
                        }
                        onClick={() => {
                          setAcaoAberta({ id: ultimo.aceite_id, tipo: 'valor' })
                          setMotivoAprov('')
                          setErroAprov('')
                          setNovoValor(String(ultimo.cobranca?.valor ?? 0))
                        }}
                      >
                        <Wallet className="mr-1 h-3 w-3" />
                        Alterar valor
                      </Button>
                    </>
                  )}
                </div>

                {/* formulário do teste (abre no próprio item) */}
                {aberto === item.produto_id && (
                  <div className="mt-1 rounded border bg-muted/30 p-2">
                    <p className="text-xs font-medium">Registrar o retorno do cliente</p>
                    <div className="mt-1 grid gap-1 sm:grid-cols-2">
                      <div>
                        <Label className="text-[11px]">Quem respondeu no cliente</Label>
                        <Input
                          value={quemAprovou}
                          onChange={(e) => setQuemAprovou(e.target.value)}
                          placeholder="Ex.: Maria — Gerente de Compras"
                          className="h-7 text-xs"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">Por onde veio o retorno</Label>
                        <Input
                          value={canal}
                          onChange={(e) => setCanal(e.target.value)}
                          className="h-7 text-xs"
                        />
                      </div>
                    </div>
                    <div className="mt-1">
                      <Label className="text-[11px]">
                        Se recusou, diga por quê (obrigatório na recusa)
                      </Label>
                      <Textarea
                        rows={2}
                        value={motivoRecusa}
                        onChange={(e) => setMotivoRecusa(e.target.value)}
                        placeholder="Ex.: não gostou do cheiro / da textura / do desempenho"
                        className="text-xs"
                      />
                    </div>
                    {erroForm && (
                      <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">
                        {erroForm}
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => registrar(item, 'aprovada')}
                        disabled={salvando}
                      >
                        <ThumbsUp className="mr-1 h-3 w-3" />
                        Cliente aprovou
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => registrar(item, 'recusada')}
                        disabled={salvando}
                      >
                        <ThumbsDown className="mr-1 h-3 w-3" />
                        Cliente recusou
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setAberto('')}
                      >
                        Cancelar
                      </Button>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Aprovou: nasce a cobrança pela regra. Recusou: a próxima amostra desta
                      proposta não é cobrada, mesmo de outra linha.
                    </p>
                  </div>
                )}

                {/* ações do aprovador */}
                {acaoAberta && ultimo && acaoAberta.id === ultimo.aceite_id && (
                  <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-2">
                    <p className="text-xs font-medium">
                      {acaoAberta.tipo === 'cortesia'
                        ? 'Autorizar cortesia desta amostra'
                        : 'Alterar o valor desta cobrança'}
                    </p>
                    {acaoAberta.tipo === 'valor' && (
                      <div className="mt-1 max-w-[160px]">
                        <Label className="text-[11px]">Novo valor (R$)</Label>
                        <Input
                          type="number"
                          value={novoValor}
                          onChange={(e) => setNovoValor(e.target.value)}
                          className="h-7 text-xs"
                        />
                      </div>
                    )}
                    <div className="mt-1">
                      <Label className="text-[11px]">Motivo (obrigatório)</Label>
                      <Textarea
                        rows={2}
                        value={motivoAprov}
                        onChange={(e) => setMotivoAprov(e.target.value)}
                        placeholder="Ex.: lead estratégico para a linha capilar — decisão comercial"
                        className="text-xs"
                      />
                    </div>
                    {erroAprov && (
                      <p className="mt-1 rounded bg-rose-50 p-1 text-[11px] text-rose-900">
                        {erroAprov}
                      </p>
                    )}
                    <div className="mt-1 flex gap-1">
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() =>
                          acaoAberta.tipo === 'cortesia'
                            ? autorizarCortesia(ultimo)
                            : alterarValor(ultimo)
                        }
                      >
                        {acaoAberta.tipo === 'cortesia'
                          ? 'Autorizar cortesia'
                          : 'Salvar novo valor'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setAcaoAberta(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <p className="mt-2 flex items-start gap-1 text-[11px] text-muted-foreground">
        <Factory className="mt-0.5 h-3 w-3 shrink-0" />
        Cliente não paga amostra. Não-cliente que visitou a fábrica recebe cortesia. Não-cliente sem
        visita paga {moeda(dados.valor_padrao)}. Segunda amostra depois de recusa nunca é cobrada.
        Cortesia e mudança de valor só com autorização do gestor comercial.
      </p>
    </div>
  )
}
