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
   Nada aqui envia mensagem: o envio é manual, feito pelo vendedor no WhatsApp dele. */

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
  const [destinatario, setDestinatario] = useState('')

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
      const [listaEnvios, listaProp] = await Promise.all([
        pb.collection('envios').getFullList<Envio>({ sort: '-created' }),
        pb.collection('propostas').getFullList<Documento>({ sort: '-created' }),
      ])
      setEnvios(listaEnvios)
      // Só proposta revisada (ou já enviada) pode ser enviada; nunca rascunho/substituída.
      setPropostas(
        listaProp.filter(
          (p) => (p.estado === 'revisada' || p.estado === 'enviada') && !p.substituido_por,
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

  async function registrarEnvio() {
    if (!docSelecionado) {
      toast({
        title: 'Escolha a proposta',
        description: 'Selecione qual proposta você enviou.',
        variant: 'destructive',
      })
      return
    }
    if (destinatario.trim().length < 3) {
      toast({
        title: 'Informe o destinatário',
        description: 'Para quem você enviou a proposta?',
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
        destinatario: destinatario.trim(),
      })
      setDestinatario('')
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
              <div>
                <Label htmlFor="dest-envio">Enviado para</Label>
                <Input
                  id="dest-envio"
                  value={destinatario}
                  onChange={(e) => setDestinatario(e.target.value)}
                  placeholder="Nome ou e-mail do contato"
                />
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
              Enviadas sem confirmação de recebimento ({enviadosSemConfirmar.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              Estas propostas foram enviadas e o cliente ainda não teve o recebimento confirmado.
            </p>
            <div className="max-h-56 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-amber-50">
                  <tr className="text-left">
                    <th className="px-2 py-1">Envio</th>
                    <th className="px-2 py-1">Proposta</th>
                    <th className="px-2 py-1">Cliente</th>
                    <th className="px-2 py-1">Enviado</th>
                    <th className="px-2 py-1">Esperando há</th>
                  </tr>
                </thead>
                <tbody>
                  {enviadosSemConfirmar.map((e) => (
                    <tr key={e.id} className="border-t">
                      <td className="px-2 py-1 font-mono text-xs">{e.envio_id}</td>
                      <td className="px-2 py-1">
                        {e.documento_id} · v{e.documento_versao}
                      </td>
                      <td className="px-2 py-1">{e.cliente_nome || '—'}</td>
                      <td className="px-2 py-1">{dataHoraBR(e.enviado_em)}</td>
                      <td className="px-2 py-1">{desde(e.enviado_em)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ---------- ENVIOS ---------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {podeVerTudo_ ? 'Todos os envios' : 'Meus envios'} ({envios.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {envios.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum envio registrado ainda.</p>
          ) : (
            <div className="max-h-[480px] space-y-3 overflow-y-auto pr-1">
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
                      <span className="text-muted-foreground">Cliente:</span>{' '}
                      {e.cliente_nome || '—'}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Enviado:</span>{' '}
                      {dataHoraBR(e.enviado_em)} · {canalLabel[e.canal] || e.canal}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Para:</span> {e.destinatario}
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
                      <p className="sm:col-span-2 text-rose-800">
                        <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                        {e.pendencia_reconciliacao}
                      </p>
                    )}
                    {e.observacoes && (
                      <p className="sm:col-span-2 text-muted-foreground">{e.observacoes}</p>
                    )}
                  </div>

                  {/* confirmação na própria linha do envio clicado */}
                  {confirmando === e.id && (
                    <div className="mt-3 space-y-2 rounded-md border bg-muted/30 p-3">
                      <p className="text-xs text-muted-foreground">
                        Confirme só depois de falar com o cliente: esta confirmação registra que ele
                        recebeu a proposta <strong>e</strong> que as dúvidas foram esclarecidas.
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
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
                      </div>
                      <div>
                        <Label htmlFor={`obs-${e.id}`}>O que ficou esclarecido ou pendente</Label>
                        <Textarea
                          id={`obs-${e.id}`}
                          value={obs}
                          onChange={(ev) => setObs(ev.target.value)}
                          rows={2}
                          placeholder="Opcional"
                        />
                      </div>
                      {erroAcao && <p className="text-sm text-destructive">{erroAcao}</p>}
                      <div className="flex gap-2">
                        <Button onClick={() => confirmarRecebimento(e)} disabled={salvando}>
                          {salvando ? 'Salvando...' : 'Confirmar recebimento'}
                        </Button>
                        <Button variant="ghost" onClick={() => setConfirmando('')}>
                          <X className="mr-1 h-4 w-4" />
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <Separator className="my-3" />
          <p className="text-xs text-muted-foreground">
            O envio é feito por você, no seu WhatsApp. O sistema guarda o registro: quem enviou,
            quando, para quem, por qual canal e qual versão da proposta.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
