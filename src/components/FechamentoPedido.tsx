/* T-F5-04 (SPEC-5-001) — BLOCO DE FECHAMENTO do pedido.

   Três ações, cada uma com a alçada decidida pelo champion em 08/12/2026:
     • REGISTRAR O ACEITE FINAL — o cliente confirma por e-mail; quem registra é o vendedor dono
       ou o gestor. O sistema NÃO lê caixa de e-mail: o registro guarda de quem veio, quando e o
       trecho da mensagem, mais quem digitou.
     • ENCERRAR O PEDIDO — vendedor dono ou gestor. O servidor recusa e diz o que falta; a tela só
       repete o que ele respondeu.
     • REABRIR — vendedor dono ou gestor, com motivo de 10 caracteres ou mais. O fechamento
       anterior fica no histórico.

   REGRAS DE TELA (lições do projeto):
     • A ação vive em BLOCO PRÓPRIO, com borda e título — nunca escondida dentro de outro bloco.
     • O que a tela mostra é o que o SERVIDOR decide: pode_agir, faltas e pode_encerrar vêm de
       /fechamento. Esconder botão não é trava — a trava é o 403/409.
     • Falta aparece como FALTA, com o dono; nunca como "regular".
     • Repetir não duplica: a mensagem do servidor diz quando já existia.
*/

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { AlertTriangle, CheckCircle2, Lock, RotateCcw, Stamp, XCircle } from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface Falta {
  codigo?: string
  texto: string
  dono?: string
}

interface Aceite {
  de: string
  email: string
  em: string
  forma: string
  trecho: string
  registrado_por: string
}

interface Historico {
  fechamento_id: string
  estado: string
  aceite_de?: string
  aceite_em?: string
  encerrado_em?: string
  encerrado_por?: string
  motivo_reabertura?: string
}

interface Situacao {
  pedido: string
  pode_agir: boolean
  estado: 'nao_iniciado' | 'aceite_registrado' | 'encerrado' | 'reaberto'
  fechamento_id: string
  aceite: Aceite | null
  encerrado_em: string
  encerrado_por: string
  valor_conferido: number
  desconto_abatido: number
  motivo_reabertura: string
  faltas: Falta[]
  pode_encerrar: boolean
  historico: Historico[]
}

interface Props {
  pedidoId: string
  onMudou?: () => void
}

// DATA: o campo `date` do banco chega como 'AAAA-MM-DD 00:00:00.000Z'. Converter com toLocaleDateString
// no fuso do Brasil RECUA UM DIA (o caso real: aceite de 08/12 aparecia como 07/12).
// Data-calendário é lida em UTC; data-hora (registro, encerramento) é lida no fuso local.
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

function reais(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// A mensagem crua do SDK vira "Something went wrong" quando o servidor nega.
// Negativa tem de ser DITA em português: o corpo do erro traz o motivo de negócio.
function mensagemDeErro(e: unknown): string {
  const qualquer = e as {
    message?: string
    response?: { message?: string; error?: string; faltas?: Falta[] }
  }
  const corpo = qualquer?.response
  if (corpo?.error) return corpo.error
  if (corpo?.message) return corpo.message
  const bruta = String(qualquer?.message || '')
  if (!bruta || /something went wrong|failed to|timeout|network/i.test(bruta)) {
    return 'O servidor não concluiu a ação. Nada foi alterado.'
  }
  return bruta
}

export default function FechamentoPedido({ pedidoId, onMudou }: Props) {
  const [situacao, setSituacao] = useState<Situacao | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [formAberto, setFormAberto] = useState(false)
  const [reabrirAberto, setReabrirAberto] = useState(false)
  const [ocupado, setOcupado] = useState('')

  const [aceiteDe, setAceiteDe] = useState('')
  const [aceiteEmail, setAceiteEmail] = useState('')
  const [aceiteEm, setAceiteEm] = useState(new Date().toISOString().slice(0, 10))
  const [trecho, setTrecho] = useState('')
  const [motivoReabrir, setMotivoReabrir] = useState('')

  const carregar = useCallback(async () => {
    if (!pedidoId) return
    setCarregando(true)
    setErro('')
    try {
      const r = await pb.send<Situacao>('/fechamento?pedido=' + encodeURIComponent(pedidoId), {
        method: 'GET',
      })
      setSituacao(r)
    } catch (e) {
      setErro(mensagemDeErro(e))
      setSituacao(null)
    } finally {
      setCarregando(false)
    }
  }, [pedidoId])

  useEffect(() => {
    setSituacao(null)
    setAviso('')
    setFormAberto(false)
    setReabrirAberto(false)
    carregar()
  }, [carregar])

  async function registrarAceite() {
    setOcupado('aceite')
    setErro('')
    setAviso('')
    try {
      const r = await pb.send<{ mensagem: string; fechamento_id: string }>('/fechamento/aceite', {
        method: 'POST',
        body: {
          pedido: pedidoId,
          aceite_de: aceiteDe,
          aceite_email_de: aceiteEmail,
          aceite_em: aceiteEm,
          aceite_trecho: trecho,
          aceite_forma: 'email',
        },
      })
      setAviso(r?.mensagem || 'Aceite registrado.')
      setFormAberto(false)
      await carregar()
      onMudou?.()
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      setOcupado('')
    }
  }

  async function encerrar() {
    setOcupado('encerrar')
    setErro('')
    setAviso('')
    try {
      const r = await pb.send<{ mensagem: string }>('/fechamento/encerrar', {
        method: 'POST',
        body: { pedido: pedidoId },
      })
      setAviso(r?.mensagem || 'Pedido encerrado.')
      await carregar()
      onMudou?.()
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      setOcupado('')
    }
  }

  async function reabrir() {
    setOcupado('reabrir')
    setErro('')
    setAviso('')
    try {
      const r = await pb.send<{ mensagem: string }>('/fechamento/reabrir', {
        method: 'POST',
        body: { pedido: pedidoId, motivo: motivoReabrir },
      })
      setAviso(r?.mensagem || 'Pedido reaberto.')
      setReabrirAberto(false)
      setMotivoReabrir('')
      await carregar()
      onMudou?.()
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      setOcupado('')
    }
  }

  const est = situacao?.estado || 'nao_iniciado'
  const encerrado = est === 'encerrado'
  const temAceite = !!situacao?.aceite
  const faltas = situacao?.faltas || []

  return (
    <Card className="border-2 border-slate-300">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Stamp className="h-4 w-4" />
          Fechamento do pedido
          {encerrado ? (
            <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
              encerrado em {dataHoraBR(situacao?.encerrado_em || '')}
            </span>
          ) : temAceite ? (
            <span className="rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900">
              aceite registrado
            </span>
          ) : (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
              aceite final não registrado
            </span>
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          O cliente confirma o aceite por e-mail; quem registra e quem encerra é o vendedor dono do
          pedido ou o gestor. O sistema registra — não envia e-mail e não lê a caixa de ninguém.
        </p>
      </CardHeader>

      <CardContent className="space-y-3">
        {carregando && <p className="text-sm text-muted-foreground">Lendo a situação do pedido…</p>}

        {erro && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{erro}</span>
          </div>
        )}

        {aviso && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{aviso}</span>
          </div>
        )}

        {situacao?.aceite && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-semibold">Aceite final · {situacao.fechamento_id}</p>
            <p className="mt-1">
              Confirmado por <strong>{situacao.aceite.de}</strong>
              {situacao.aceite.email ? ' (' + situacao.aceite.email + ')' : ''} em{' '}
              {dataBR(situacao.aceite.em)}, por e-mail.
            </p>
            {situacao.aceite.trecho && (
              <p className="mt-1 border-l-2 border-slate-300 pl-2 text-xs italic text-muted-foreground">
                “{situacao.aceite.trecho}”
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              Registrado no sistema por {situacao.aceite.registrado_por || '—'}.
            </p>
          </div>
        )}

        {!encerrado && faltas.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-950">
              <AlertTriangle className="h-4 w-4" />
              Falta para poder encerrar ({faltas.length})
            </p>
            <ul className="mt-2 space-y-1 text-sm text-amber-950">
              {faltas.map((f, i) => (
                <li key={i}>
                  <span className="font-medium">•</span> {f.texto}
                  {f.dono ? (
                    <span className="text-xs text-amber-900"> — dono: {f.dono}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}

        {encerrado && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">
            <p className="font-semibold">Pedido encerrado em {situacao?.fechamento_id}</p>
            <p className="mt-1">
              Por {situacao?.encerrado_por || '—'} em {dataHoraBR(situacao?.encerrado_em || '')}.
            </p>
            <p className="mt-1">
              Valor conferido:{' '}
              {situacao && situacao.valor_conferido > 0 ? (
                <strong>{reais(situacao.valor_conferido)}</strong>
              ) : (
                <em className="text-emerald-900">
                  não informado — nenhuma proposta com valor foi encontrada para este pedido
                </em>
              )}
              {situacao && situacao.desconto_abatido > 0 ? (
                <>
                  {' '}
                  · desconto abatido no acerto: <strong>{reais(situacao.desconto_abatido)}</strong>
                </>
              ) : null}
            </p>
            <p className="mt-1 text-xs">
              O fechamento é um ato registrado. A proposta enviada não é reescrita e nenhum valor é
              alterado por esta tela.
            </p>
          </div>
        )}

        <Separator />

        {!situacao?.pode_agir ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Lock className="h-4 w-4" />
            Você não tem alçada sobre este pedido: registrar o aceite e encerrar são do vendedor
            dono ou do gestor.
          </p>
        ) : (
          <div className="space-y-3">
            {!temAceite && !encerrado && (
              <div className="space-y-2">
                {!formAberto ? (
                  <Button
                    type="button"
                    onClick={() => {
                      setAviso('')
                      setFormAberto(true)
                    }}
                  >
                    Registrar o aceite final
                  </Button>
                ) : (
                  <div className="space-y-3 rounded-lg border border-slate-300 bg-white p-3">
                    <p className="text-sm font-semibold">Aceite final recebido por e-mail</p>
                    <p className="text-xs text-muted-foreground">
                      Preencha com o que o cliente escreveu. O trecho é a prova do aceite — sem ele
                      não dá para dizer que o cliente aprovou.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="aceite-de">Quem confirmou (do lado do cliente)</Label>
                        <Input
                          id="aceite-de"
                          value={aceiteDe}
                          onChange={(e) => setAceiteDe(e.target.value)}
                          placeholder="Nome de quem respondeu"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="aceite-email">E-mail de quem confirmou (opcional)</Label>
                        <Input
                          id="aceite-email"
                          value={aceiteEmail}
                          onChange={(e) => setAceiteEmail(e.target.value)}
                          placeholder="nome@empresa.com.br"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="aceite-em">Data da confirmação</Label>
                        <Input
                          id="aceite-em"
                          type="date"
                          value={aceiteEm}
                          onChange={(e) => setAceiteEm(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="aceite-trecho">
                        O trecho da mensagem do cliente (mínimo 10 caracteres)
                      </Label>
                      <Textarea
                        id="aceite-trecho"
                        value={trecho}
                        onChange={(e) => setTrecho(e.target.value)}
                        rows={3}
                        placeholder="Cole aqui a frase em que o cliente aprova a proposta."
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        onClick={registrarAceite}
                        disabled={ocupado === 'aceite'}
                      >
                        {ocupado === 'aceite' ? 'Registrando…' : 'Salvar o aceite'}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setFormAberto(false)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {temAceite && !encerrado && (
              <div className="space-y-2">
                <Button
                  type="button"
                  onClick={encerrar}
                  disabled={ocupado === 'encerrar' || faltas.length > 0}
                >
                  {ocupado === 'encerrar' ? 'Encerrando…' : 'Encerrar o pedido'}
                </Button>
                {faltas.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    O botão fica indisponível enquanto houver falta acima. O servidor também
                    recusaria: a trava não é a tela.
                  </p>
                )}
              </div>
            )}

            {encerrado && (
              <div className="space-y-2">
                {!reabrirAberto ? (
                  <Button type="button" variant="outline" onClick={() => setReabrirAberto(true)}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Reabrir o pedido
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-slate-300 bg-white p-3">
                    <Label htmlFor="motivo-reabrir">
                      Por que o pedido volta (mínimo 10 caracteres)
                    </Label>
                    <Textarea
                      id="motivo-reabrir"
                      value={motivoReabrir}
                      onChange={(e) => setMotivoReabrir(e.target.value)}
                      rows={2}
                      placeholder="Ex.: cliente pediu troca do cheiro da amostra"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" onClick={reabrir} disabled={ocupado === 'reabrir'}>
                        {ocupado === 'reabrir' ? 'Reabrindo…' : 'Confirmar a reabertura'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setReabrirAberto(false)}
                      >
                        Cancelar
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Reabrir não apaga nada: o fechamento anterior fica no histórico e um novo
                      começa pelo aceite.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {situacao && situacao.historico.length > 0 && (
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-semibold">Histórico de fechamento</p>
            <ul className="mt-2 space-y-1 text-xs">
              {situacao.historico.map((h) => (
                <li key={h.fechamento_id} className="border-t border-black/5 pt-1">
                  <span className="font-medium">{h.fechamento_id}</span> · {h.estado}
                  {h.aceite_de ? ' · aceite de ' + h.aceite_de : ''}
                  {h.aceite_em ? ' em ' + dataBR(h.aceite_em) : ''}
                  {h.encerrado_em ? ' · encerrado em ' + dataHoraBR(h.encerrado_em) : ''}
                  {h.motivo_reabertura ? ' · reaberto: ' + h.motivo_reabertura : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
