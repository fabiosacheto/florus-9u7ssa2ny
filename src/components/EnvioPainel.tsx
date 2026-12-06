/* T-F3-006 — Envio da proposta com registro (SPEC-3-004).
   Processo do champion (23/11/2026): o vendedor gera o PDF pelo sistema, envia pelo
   WhatsApp e REGISTRA o ato aqui. Depois ele fala com o cliente e registra a
   CONFIRMAÇÃO DE RECEBIMENTO — um ato só, que significa "recebeu e dúvidas
   esclarecidas". Não são dois campos: é uma ligação.
   Regras que esta tela respeita:
     • só proposta revisada entra como opção de envio (o servidor também barra);
     • confirmar exige dizer com quem do cliente se falou — não se confirma no vácuo;
     • o fato do envio (data, canal, destinatário) não é reescrito depois;
     • o painel do gestor mostra o que foi enviado e NÃO confirmado, sem prazo inventado.
   Nada aqui envia mensagem: o envio é manual, feito pelo vendedor no WhatsApp dele.

   T-F4-007 (05/12/2026): O DESTINATÁRIO DEIXOU DE SER TEXTO DIGITADO.
   A pendência P3 da Fase 3 mostrou que "Maria Erotides" e "Maria — Gerente de Compras
   (+55 11 99311-7171)" são a mesma pessoa e viravam DOIS envios da mesma proposta.
   A escolha do champion: vincular ao CONTATO DO PEDIDO, com telefone/e-mail como rede.
   Então o vendedor escolhe a proposta e o contato vem com ela; escrever outro nome é a
   exceção declarada. A chave da comparação é calculada no SERVIDOR. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { AlertTriangle, Check, Clock, Download, Send, X } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'

interface Envio {
  id: string
  envio_id: string
  tipo_documento: 'proposta' | 'folder'
  documento_id: string
  documento_versao: number
  pedido_id: string
  cliente_nome: string
  enviado_em: string
  canal: 'whatsapp' | 'email'
  destinatario: string
  /* T-F4-007: identidade usada para não duplicar. Calculada no servidor. */
  destinatario_chave?: string
  destinatario_origem?: 'contato_pedido' | 'telefone' | 'email' | 'texto'
  vendedor_id: string
  vendedor_nome: string
  confirmado_em: string
  confirmado_por: string
  contato_confirmacao: string
  meio_confirmacao: string
  observacoes: string
  estado: 'enviado' | 'confirmado' | 'falhou'
  pendencia_reconciliacao: string
}

interface Documento {
  proposta_id?: string
  folder_id?: string
  versao: number
  estado: string
  cliente_nome?: string
  titulo?: string
  pedido_id?: string
}

/** O contato que já vive no pedido — a identidade estável do destinatário (T-F4-007). */
interface ContatoPedido {
  nome: string
  cargo: string
  celular: string
  email: string
}

const canalLabel: Record<string, string> = { whatsapp: 'WhatsApp', email: 'E-mail' }

function dataHoraBR(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Dias corridos desde o envio — mostrado como informação, nunca como cobrança. */
function desde(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  const dias = Math.floor((Date.now() - d.getTime()) / 86400000)
  if (dias <= 0) return 'hoje'
  return dias === 1 ? '1 dia' : `${dias} dias`
}

interface EnvioPainelProps {
  onVoltar: () => void
}

export default function EnvioPainel({ onVoltar }: EnvioPainelProps) {
  const [envios, setEnvios] = useState<Envio[]>([])
  const [propostas, setPropostas] = useState<Documento[]>([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)

  // formulário de envio
  const [docSel, setDocSel] = useState('')
  const [canal, setCanal] = useState<'whatsapp' | 'email'>('whatsapp')
  // T-F4-007 — o destinatário é o CONTATO DO PEDIDO. «Outro destinatário» é a exceção
  // declarada (ex.: enviar ao diretor, que não é o contato do pedido).
  const [destinoModo, setDestinoModo] = useState<'contato' | 'outro'>('contato')
  const [destinatarioOutro, setDestinatarioOutro] = useState('')
  const [pedidos, setPedidos] = useState<Record<string, ContatoPedido>>({})

  // confirmação (na própria linha do envio clicado)
  const [confirmando, setConfirmando] = useState<string>('')
  const [contato, setContato] = useState('')
  const [meio, setMeio] = useState('')
  const [obs, setObs] = useState('')
  const [erroAcao, setErroAcao] = useState('')

  const podeVerTudo_ = podeVerTudo()

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const [listaEnvios, listaProp, listaPedidos] = await Promise.all([
        pb.collection('envios').getFullList<Envio>({ sort: '-created' }),
        pb.collection('propostas').getFullList<Documento>({ sort: '-created' }),
        pb.collection('pedidos').getFullList<{
          pedido_id: string
          contato_nome?: string
          contato?: string
          contato_celular?: string
          contato_email?: string
          contato_cargo?: string
        }>({ sort: '-created', filter: 'arquivado != true' }),
      ])
      // LISTA LIMPA (pedido do champion, 04/12): só entra o que é de pedido vivo. Registro de
      // ensaio em pedido arquivado fica no banco (retenção) e FORA da tela de trabalho.
      const vivos = new Set(listaPedidos.map((p) => p.pedido_id))
      setEnvios(listaEnvios.filter((e) => vivos.has(e.pedido_id)))
      const mapa: Record<string, ContatoPedido> = {}
      for (const p of listaPedidos) {
        mapa[p.pedido_id] = {
          nome: (p.contato_nome || p.contato || '').trim(),
          cargo: (p.contato_cargo || '').trim(),
          celular: (p.contato_celular || '').trim(),
          email: (p.contato_email || '').trim(),
        }
      }
      setPedidos(mapa)
      // Só proposta revisada (ou já enviada), nunca rascunho/substituída — e só de pedido vivo.
      setPropostas(
        listaProp.filter(
          (p) =>
            (p.estado === 'revisada' || p.estado === 'enviada') &&
            !p.substituido_por &&
            p.pedido_id &&
            vivos.has(p.pedido_id),
        ),
      )
    } catch {
      toast({
        title: 'Erro ao carregar envios',
        description: 'Não foi possível listar os envios registrados.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const enviadosSemConfirmar = useMemo(() => envios.filter((e) => e.estado === 'enviado'), [envios])

  const docSelecionado = useMemo(
    () => propostas.find((p) => p.proposta_id === docSel),
    [propostas, docSel],
  )

  const contatoDoPedidoSelecionado = useMemo(() => {
    if (!docSelecionado?.pedido_id) return null
    return pedidos[docSelecionado.pedido_id] || null
  }, [docSelecionado, pedidos])

  async function registrarEnvio() {
    if (!docSelecionado) {
      toast({
        title: 'Escolha a proposta',
        description: 'Selecione qual proposta você enviou.',
        variant: 'destructive',
      })
      return
    }
    // T-F4-007: o caminho normal é o contato do pedido; só na exceção o vendedor escreve.
    const destinatario =
      destinoModo === 'contato'
        ? (contatoDoPedidoSelecionado?.nome || '').trim()
        : destinatarioOutro.trim()
    if (destinatario.length < 3) {
      toast({
        title:
          destinoModo === 'contato'
            ? 'Este pedido não tem contato cadastrado'
            : 'Informe o destinatário',
        description:
          destinoModo === 'contato'
            ? 'Escolha «Outro destinatário» e escreva para quem você enviou.'
            : 'Para quem você enviou a proposta?',
        variant: 'destructive',
      })
      return
    }
    setSalvando(true)
    try {
      await pb.collection('envios').create({
        tipo_documento: 'proposta',
        documento_id: docSelecionado.proposta_id,
        canal,
        destinatario,
      })
      setDestinatarioOutro('')
      setDestinoModo('contato')
      setDocSel('')
      await carregar()
      toast({
        title: 'Envio registrado',
        description: 'Agora fale com o cliente e registre a confirmação de recebimento.',
      })
    } catch (e) {
      const msg = (e as { message?: string })?.message || 'Não foi possível registrar o envio.'
      toast({ title: 'Envio não registrado', description: msg, variant: 'destructive' })
    } finally {
      setSalvando(false)
    }
  }

  function abrirConfirmacao(id: string) {
    setConfirmando(id)
    setContato('')
    setMeio('')
    setObs('')
    setErroAcao('')
  }

  async function confirmarRecebimento(envio: Envio) {
    setErroAcao('')
    if (contato.trim().length < 2) {
      setErroAcao('Informe com quem do lado do cliente você falou.')
      return
    }
    setSalvando(true)
    try {
      await pb.collection('envios').update(envio.id, {
        acao: 'confirmar_recebimento',
        contato_confirmacao: contato.trim(),
        meio_confirmacao: meio.trim(),
        observacoes: obs.trim(),
      })
      setConfirmando('')
      await carregar()
      toast({
        title: 'Recebimento confirmado',
        description: 'Cliente recebeu a proposta e as dúvidas foram esclarecidas.',
      })
    } catch (e) {
      setErroAcao((e as { message?: string })?.message || 'A confirmação não foi registrada.')
    } finally {
      setSalvando(false)
    }
  }

  function imprimirProposta(propostaId: string) {
    // O PDF é gerado pelo próprio navegador a partir da proposta — o vendedor baixa e envia.
    window.open(`/?proposta=${encodeURIComponent(propostaId)}&imprimir=1`, '_blank')
  }

  if (carregando) {
    return (
      <div className="container mx-auto max-w-5xl p-6">
        <p className="text-muted-foreground">Carregando envios...</p>
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Envio da proposta</h1>
          <p className="text-sm text-muted-foreground">
            Você baixa o PDF, envia pelo WhatsApp e registra aqui. Depois liga para o cliente e
            confirma o recebimento.
          </p>
        </div>
        <Button variant="outline" onClick={onVoltar}>
          Voltar
        </Button>
      </div>

      {/* ---------- REGISTRAR ENVIO ---------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Send className="h-4 w-4" />
            Registrar um envio
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Só aparece aqui a proposta que já foi <strong>revisada</strong>. Se a sua não estiver na
            lista, revise-a primeiro — rascunho não pode ser enviado.
          </p>
          {propostas.length === 0 ? (
            <p className="text-sm text-amber-800">
              Nenhuma proposta revisada disponível para envio.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <Label htmlFor="doc-envio">Proposta</Label>
                <Select value={docSel} onValueChange={setDocSel}>
                  <SelectTrigger id="doc-envio">
                    <SelectValue placeholder="Escolha a proposta revisada" />
                  </SelectTrigger>
                  <SelectContent>
                    {propostas.map((p) => (
                      <SelectItem key={p.id} value={p.proposta_id || ''}>
                        {p.proposta_id} · v{p.versao} · {p.cliente_nome || 'sem cliente'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="canal-envio">Canal</Label>
                <Select value={canal} onValueChange={(v) => setCanal(v as 'whatsapp' | 'email')}>
                  <SelectTrigger id="canal-envio">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="whatsapp">WhatsApp</SelectItem>
                    <SelectItem value="email">E-mail</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <Label>Enviado para</Label>
                {/* T-F4-007 — o destinatário é o CONTATO DO PEDIDO, e a tela diz por quê:
                    o mesmo contato escrito de dois jeitos criava dois envios da mesma proposta. */}
                <div className="mt-1 rounded-md border bg-muted/30 p-3 text-sm">
                  {docSelecionado ? (
                    contatoDoPedidoSelecionado?.nome ? (
                      <div className="space-y-1">
                        <p className="font-medium">
                          {contatoDoPedidoSelecionado.nome}
                          {contatoDoPedidoSelecionado.cargo
                            ? ` · ${contatoDoPedidoSelecionado.cargo}`
                            : ''}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {[contatoDoPedidoSelecionado.celular, contatoDoPedidoSelecionado.email]
                            .filter(Boolean)
                            .join(' · ') || 'sem telefone nem e-mail cadastrado'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          É o contato deste pedido: um envio por contato e por versão da proposta.
                        </p>
                      </div>
                    ) : (
                      <p className="text-amber-800">
                        Este pedido não tem contato cadastrado — preencha o contato no pedido, ou
                        escolha «Outro destinatário» abaixo.
                      </p>
                    )
                  ) : (
                    <p className="text-muted-foreground">
                      Escolha a proposta acima para ver o contato do pedido.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-4">
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="radio"
                        checked={destinoModo === 'contato'}
                        onChange={() => setDestinoModo('contato')}
                      />
                      Contato do pedido
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="radio"
                        checked={destinoModo === 'outro'}
                        onChange={() => setDestinoModo('outro')}
                      />
                      Outro destinatário
                    </label>
                  </div>
                  {destinoModo === 'outro' && (
                    <div className="mt-2">
                      <Input
                        id="dest-envio"
                        value={destinatarioOutro}
                        onChange={(e) => setDestinatarioOutro(e.target.value)}
                        placeholder="Nome de quem recebeu (ex.: diretor, sócio)"
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        Use só quando quem recebeu não é o contato do pedido — fica registrado que o
                        envio foi fora do contato.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={registrarEnvio} disabled={salvando || propostas.length === 0}>
              <Send className="mr-2 h-4 w-4" />
              {salvando ? 'Registrando...' : 'Registrar envio'}
            </Button>
            {docSelecionado && (
              <Button
                variant="outline"
                onClick={() => imprimirProposta(docSelecionado.proposta_id || '')}
              >
                <Download className="mr-2 h-4 w-4" />
                Abrir proposta para salvar o PDF
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ---------- PAINEL DO GESTOR ---------- */}
      {podeVerTudo_ && enviadosSemConfirmar.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4" />
              Enviadas, ainda sem confirmação ({enviadosSemConfirmar.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p className="mb-2 text-muted-foreground">
              Isto é informação, não cobrança: o tempo abaixo é quanto já passou desde o envio.
            </p>
            {enviadosSemConfirmar.map((e) => (
              <p key={e.id}>
                <strong>{e.envio_id}</strong> · {e.cliente_nome || '—'} · Para: {e.destinatario} ·
                esperando há {desde(e.enviado_em)}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      {/* ---------- LISTA DE ENVIOS ---------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Envios registrados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {envios.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhum envio registrado para os pedidos em andamento.
            </p>
          )}
          {envios.map((e) => (
            <div key={e.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{e.envio_id}</span>
                  <Badge
                    className={
                      e.estado === 'confirmado'
                        ? 'bg-emerald-100 text-emerald-900'
                        : e.estado === 'falhou'
                          ? 'bg-rose-100 text-rose-900'
                          : 'bg-amber-100 text-amber-900'
                    }
                  >
                    {e.estado === 'confirmado'
                      ? 'Recebimento confirmado'
                      : e.estado === 'falhou'
                        ? 'Falhou — reconciliação'
                        : 'Enviado, sem confirmação'}
                  </Badge>
                  {e.observacoes?.startsWith('[DUPLICADO') && (
                    <Badge className="bg-slate-200 text-slate-800">duplicado</Badge>
                  )}
                </div>
                {e.estado === 'enviado' && (
                  <Button size="sm" variant="outline" onClick={() => abrirConfirmacao(e.id)}>
                    <Check className="mr-1 h-3.5 w-3.5" />
                    Confirmar recebimento
                  </Button>
                )}
              </div>

              <div className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                <p>
                  <span className="text-muted-foreground">Proposta:</span> {e.documento_id} · v
                  {e.documento_versao}
                </p>
                <p>
                  <span className="text-muted-foreground">Cliente:</span> {e.cliente_nome || '—'}
                </p>
                <p>
                  <span className="text-muted-foreground">Enviado:</span> {dataHoraBR(e.enviado_em)}{' '}
                  · {canalLabel[e.canal] || e.canal}
                </p>
                <p>
                  <span className="text-muted-foreground">Para:</span> {e.destinatario}
                  {e.destinatario_origem === 'texto' && (
                    <span className="ml-2 text-xs text-amber-800">(fora do contato do pedido)</span>
                  )}
                </p>
                {e.estado === 'confirmado' && (
                  <>
                    <p>
                      <span className="text-muted-foreground">Confirmado:</span>{' '}
                      {dataHoraBR(e.confirmado_em)} por {e.confirmado_por || '—'}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Falou com:</span>{' '}
                      {e.contato_confirmacao}
                      {e.meio_confirmacao ? ` · ${e.meio_confirmacao}` : ''}
                    </p>
                  </>
                )}
                {e.estado === 'falhou' && e.pendencia_reconciliacao && (
                  <p className="text-rose-800 sm:col-span-2">
                    <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                    {e.pendencia_reconciliacao}
                  </p>
                )}
                {e.observacoes && (
                  <p className="text-muted-foreground sm:col-span-2">{e.observacoes}</p>
                )}
              </div>

              {/* confirmação na própria linha do envio clicado */}
              {confirmando === e.id && (
                <>
                  <Separator className="my-3" />
                  <div className="space-y-2">
                    <div>
                      <Label htmlFor={`contato-${e.id}`}>Falou com quem, no cliente?</Label>
                      <Input
                        id={`contato-${e.id}`}
                        value={contato}
                        onChange={(ev) => setContato(ev.target.value)}
                        placeholder="Nome e função"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`meio-${e.id}`}>Como foi a conversa?</Label>
                      <Input
                        id={`meio-${e.id}`}
                        value={meio}
                        onChange={(ev) => setMeio(ev.target.value)}
                        placeholder="Ligação, reunião, mensagem"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`obs-${e.id}`}>O que ficou esclarecido ou pendente</Label>
                      <Textarea
                        id={`obs-${e.id}`}
                        value={obs}
                        onChange={(ev) => setObs(ev.target.value)}
                        rows={2}
                      />
                    </div>
                    {erroAcao && <p className="text-sm text-rose-800">{erroAcao}</p>}
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => confirmarRecebimento(e)} disabled={salvando}>
                        <Check className="mr-1 h-3.5 w-3.5" />
                        Confirmar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmando('')}
                        disabled={salvando}
                      >
                        <X className="mr-1 h-3.5 w-3.5" />
                        Cancelar
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
