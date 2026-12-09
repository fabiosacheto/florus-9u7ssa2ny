/* T-F5-06 — QUALIDADE DO CONTEÚDO (SPEC-5-002).
   Decisão do champion (09/12/2026): "pendência crítica bloqueia o envio e a lista vai para gestor
   e Regulatório."

   Esta tela é LEITURA. Ela mostra o que o servidor verificou — não verifica por conta própria e
   não deixa ninguém "resolver" nada por aqui. Quem corrige é o Marketing (conteúdo) e o vendedor
   (cotação); esta tela só diz o que está no caminho e quem procurar.

   Ausência de dado aparece como ausência, com o motivo. "Não avaliado" nunca vira "aprovado". */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertTriangle, ArrowLeft, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react'
import pb from '@/lib/pocketbase/client'

interface Problema {
  codigo: string
  rotulo: string
  critico: boolean
  dono: string
  bloco?: string
  conteudo_id?: string
}

interface DocumentoVerificado {
  tipo: string
  documento_id: string
  pedido_id: string
  estado: string
  blocos_verificados: number
  problemas: Problema[]
}

interface Resposta {
  lido_em: string
  documentos: DocumentoVerificado[]
  resumo: {
    documentos: number
    com_problema: number
    sem_problema: number
    problemas_criticos: number
  }
  regra: string
  limite: string
  quem_ve: string
}

export default function QualidadeConteudo({ onVoltar }: { onVoltar: () => void }) {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const r = await pb.send<Resposta>('/guardiao-qualidade', { method: 'GET' })
      setDados(r)
    } catch (e) {
      // A negativa do servidor (403) e a falha de leitura (500) vêm com o motivo em português.
      // Nada é mostrado como "tudo certo" quando a verificação não aconteceu.
      const msg = (e as { response?: { error?: string }; message?: string })?.response?.error
      setErro(
        msg ||
          'Não foi possível verificar agora. Sem ler a fonte, esta tela não afirma que está tudo certo.',
      )
      setDados(null)
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const comProblema = dados ? dados.documentos.filter((d) => d.problemas.length > 0) : []
  const limpos = dados ? dados.documentos.filter((d) => d.problemas.length === 0) : []

  return (
    <div className="container mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Qualidade do conteúdo</h1>
          <p className="text-sm text-muted-foreground">
            O que não pode ir ao cliente hoje, e de quem é cada correção. Só leitura: esta tela não
            aprova, não corrige e não envia.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={carregar} disabled={carregando}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {carregando ? 'Verificando…' : 'Verificar de novo'}
          </Button>
          <Button variant="outline" onClick={onVoltar}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Voltar
          </Button>
        </div>
      </div>

      {erro && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">A verificação não aconteceu</p>
            <p className="mt-1">{erro}</p>
          </div>
        </div>
      )}

      {dados && (
        <>
          {/* resumo */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Documentos verificados
              </p>
              <p className="text-2xl font-semibold">{dados.resumo.documentos}</p>
              <p className="text-xs text-muted-foreground">propostas e folders vivos</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Com pendência crítica
              </p>
              <p className="text-2xl font-semibold text-rose-700">{dados.resumo.com_problema}</p>
              <p className="text-xs text-muted-foreground">
                {dados.resumo.problemas_criticos} problema(s) no total
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Sem pendência</p>
              <p className="text-2xl font-semibold text-emerald-700">{dados.resumo.sem_problema}</p>
              <p className="text-xs text-muted-foreground">todos os blocos verificáveis</p>
            </div>
          </div>

          {/* a regra */}
          <Card className="border-2 border-slate-300">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="h-4 w-4" />
                A regra em vigor
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>{dados.regra}</p>
              <p className="text-xs text-muted-foreground">Limite declarado: {dados.limite}</p>
              <p className="text-xs text-muted-foreground">
                Quem está vendo: {dados.quem_ve} · lido do sistema em{' '}
                {new Date(dados.lido_em).toLocaleString('pt-BR')}
              </p>
            </CardContent>
          </Card>

          {/* com pendência */}
          <Card className="border-2 border-rose-300">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-rose-900">
                <AlertTriangle className="h-4 w-4" />
                Bloqueiam o envio ({comProblema.length})
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Enquanto estiverem assim, o servidor recusa o envio — não é a tela que impede, é o
                envio que não passa.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {comProblema.length === 0 ? (
                <p className="text-sm text-emerald-800">
                  Nenhum documento com pendência crítica no momento.
                </p>
              ) : (
                comProblema.map((d) => (
                  <div key={d.documento_id} className="rounded-lg border bg-rose-50/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold">{d.documento_id}</span>
                      <Badge variant="outline">{d.tipo}</Badge>
                      <Badge variant="outline">{d.estado || 'sem estado'}</Badge>
                      <span className="text-xs text-muted-foreground">
                        pedido {d.pedido_id || '—'} · {d.blocos_verificados} bloco(s)
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {d.problemas.map((p, i) => (
                        <li key={i} className="text-sm">
                          <span className="font-medium">{p.rotulo}</span>
                          <span className="ml-1 text-xs text-muted-foreground">
                            · dono: {p.dono}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* sem pendência */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                Verificados sem pendência ({limpos.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {limpos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum documento nesta condição.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="px-3 py-2 text-left font-medium">Documento</th>
                        <th className="px-3 py-2 text-left font-medium">Tipo</th>
                        <th className="px-3 py-2 text-left font-medium">Estado</th>
                        <th className="px-3 py-2 text-right font-medium">Blocos conferidos</th>
                      </tr>
                    </thead>
                    <tbody>
                      {limpos.map((d) => (
                        <tr key={d.documento_id} className="border-t">
                          <td className="px-3 py-2 font-mono text-xs">{d.documento_id}</td>
                          <td className="px-3 py-2 text-xs">{d.tipo}</td>
                          <td className="px-3 py-2 text-xs">{d.estado || '—'}</td>
                          <td className="px-3 py-2 text-right text-xs">{d.blocos_verificados}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground">
            T-F5-06 · lê <code>conteudos</code>, <code>propostas</code> e <code>folders</code> com a
            permissão do servidor. A verificação acontece no envio, não por agendamento — não há
            rotina rodando em segundo plano.
          </p>
        </>
      )}
    </div>
  )
}
