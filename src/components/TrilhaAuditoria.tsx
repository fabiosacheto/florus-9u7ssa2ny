/* T-F3-007 — Trilha de auditoria: consulta e exportação (SPEC-3-004 / padrão T-F2-007).
   O que esta tela responde: quem fez, com qual papel, o que mudou (antes → depois), por quê,
   qual versão e se deu certo — em pedidos, conteúdo, proposta, folder e envio.
   Regras:
     • só gestor/admin abre (a coleção `auditoria` tem RLS para esses papéis);
     • o CSV sai SANITIZADO: sem nome da pessoa, com o ID — decisão do champion em 23/10
       (accountability por ID, sem espalhar dado pessoal em planilha);
     • nada aqui escreve: é leitura pura da trilha. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { Download, FileSearch, RefreshCw } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { podeVerTudo } from '@/lib/papeis'

interface Evento {
  id: string
  event_id: string
  created: string
  acao: string
  campo: string
  pedido_id_ref: string
  antes: string
  depois: string
  motivo: string
  versao: number
  resultado: string
  ator_id: string
  ator_nome: string
  ator_papel: string
}

/** Ações agrupadas por superfície — usado no filtro e no rótulo amigável. */
const SUPERFICIE: Record<string, string[]> = {
  Pedidos: ['criar', 'editar', 'rollback', 'negar'],
  Conteúdo: [
    'criar_conteudo',
    'editar_conteudo',
    'aprovar_conteudo',
    'substituir_conteudo',
    'conferir_conteudo',
    'negar',
  ],
  Proposta: [
    'montar_proposta',
    'revisar_proposta',
    'editar_proposta',
    'nova_versao_proposta',
    'rollback_proposta',
    'alterar_condicoes_proposta',
    'aprovar_condicoes_proposta',
    'registrar_amostras_proposta',
  ],
  Folder: [
    'montar_folder',
    'revisar_folder',
    'nova_versao_folder',
    'rollback_folder',
    'arquivar_folder',
  ],
  Envio: ['registrar_envio', 'confirmar_recebimento', 'registrar_falha', 'marcar_duplicado'],
  'Follow-up': [
    'criar_followup',
    'criar_followup_manual',
    'configurar_sla',
    'adiar_followup',
    'encerrar_followup',
    'reabrir_followup',
    'concluir_followup',
  ],
  Catálogo: ['criar_produto', 'editar_produto', 'aprovar_produto', 'rollback_produto'],
  Preço: ['alterar_preco', 'aprovar_preco', 'rejeitar_preco', 'rollback_preco'],
  Investimento: [
    'calcular_investimento',
    'recalcular_investimento',
    'aprovar_investimento',
    'rollback_investimento',
  ],
}

const ROTULO_ACAO: Record<string, string> = {
  criar: 'Criou',
  editar: 'Editou',
  rollback: 'Restaurou versão',
  negar: 'Ação negada',
  criar_conteudo: 'Criou conteúdo',
  editar_conteudo: 'Editou conteúdo',
  aprovar_conteudo: 'Aprovou conteúdo',
  substituir_conteudo: 'Substituiu conteúdo',
  conferir_conteudo: 'Conferiu conteúdo',
  montar_proposta: 'Montou proposta',
  revisar_proposta: 'Revisou proposta',
  editar_proposta: 'Editou proposta',
  nova_versao_proposta: 'Criou nova versão da proposta',
  rollback_proposta: 'Rollback da proposta',
  alterar_condicoes_proposta: 'Alterou condições',
  aprovar_condicoes_proposta: 'Aprovou condições',
  registrar_amostras_proposta: 'Registrou amostras',
  montar_folder: 'Montou folder',
  revisar_folder: 'Revisou folder',
  nova_versao_folder: 'Criou nova versão do folder',
  rollback_folder: 'Rollback do folder',
  arquivar_folder: 'Arquivou folder',
  registrar_envio: 'Registrou envio',
  confirmar_recebimento: 'Confirmou recebimento',
  registrar_falha: 'Registrou falha',
  marcar_duplicado: 'Marcou envio duplicado',
  criar_followup: 'Criou a próxima ação',
  criar_followup_manual: 'Criou a próxima ação à mão',
  configurar_sla: 'Alterou o prazo do follow-up',
  adiar_followup: 'Adiou o prazo da oportunidade',
  encerrar_followup: 'Encerrou a oportunidade',
  reabrir_followup: 'Reabriu a oportunidade',
  concluir_followup: 'Concluiu a próxima ação',
  criar_produto: 'Criou produto',
  editar_produto: 'Editou produto',
  aprovar_produto: 'Aprovou produto',
  rollback_produto: 'Rollback do produto',
  alterar_preco: 'Alterou preço',
  aprovar_preco: 'Aprovou preço',
  rejeitar_preco: 'Rejeitou preço',
  rollback_preco: 'Rollback do preço',
  calcular_investimento: 'Calculou investimento',
  recalcular_investimento: 'Recalculou investimento',
  aprovar_investimento: 'Aprovou investimento',
  rollback_investimento: 'Rollback do investimento',
}

function dataHora(iso: string) {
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

/** Mostra o valor de forma legível sem despejar JSON cru. */
function valor(v: string) {
  if (!v) return '—'
  const s = String(v)
  if (s.length > 90) return s.slice(0, 90) + '…'
  return s
}

interface TrilhaAuditoriaProps {
  onVoltar: () => void
}

export default function TrilhaAuditoria({ onVoltar }: TrilhaAuditoriaProps) {
  const [eventos, setEventos] = useState<Evento[]>([])
  const [carregando, setCarregando] = useState(true)
  const [superficie, setSuperficie] = useState('todas')
  const [filtroAtor, setFiltroAtor] = useState('')
  const [dias, setDias] = useState('30')
  const [soNegados, setSoNegados] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const desde = new Date(Date.now() - Number(dias) * 86400000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19)
      const lista = await pb.collection('auditoria').getFullList<Evento>({
        filter: `created >= "${desde}"`,
        sort: '-created',
      })
      setEventos(lista)
    } catch {
      toast({
        title: 'Erro ao carregar a trilha',
        description: 'Não foi possível ler a auditoria.',
        variant: 'destructive',
      })
    } finally {
      setCarregando(false)
    }
  }, [dias])

  useEffect(() => {
    carregar()
  }, [carregar])

  const filtrados = useMemo(() => {
    const acoes = superficie === 'todas' ? null : SUPERFICIE[superficie] || []
    const termo = filtroAtor.trim().toLowerCase()
    return eventos.filter((e) => {
      if (acoes && !acoes.includes(e.acao)) return false
      if (soNegados && e.resultado !== 'negado') return false
      if (termo) {
        const alvo =
          `${e.ator_nome || ''} ${e.ator_papel || ''} ${e.pedido_id_ref || ''}`.toLowerCase()
        if (!alvo.includes(termo)) return false
      }
      return true
    })
  }, [eventos, superficie, filtroAtor, soNegados])

  function csvEscape(v: unknown) {
    const s = String(v ?? '')
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes(';')) {
      return '"' + s.replace(/"/g, '""') + '"'
    }
    return s
  }

  function exportar() {
    // SANITIZADO: sem ator_nome (dado pessoal) — mantém ator_id, papel, campo, antes/depois.
    const cab = [
      'event_id',
      'created',
      'acao',
      'campo',
      'objeto_ref',
      'ator_papel',
      'ator_id',
      'antes',
      'depois',
      'motivo',
      'versao',
      'resultado',
    ]
    const linhas = [cab.join(',')]
    for (const e of filtrados) {
      linhas.push(
        [
          csvEscape(e.event_id),
          csvEscape(e.created),
          csvEscape(e.acao),
          csvEscape(e.campo),
          csvEscape(e.pedido_id_ref),
          csvEscape(e.ator_papel),
          csvEscape(e.ator_id),
          csvEscape(e.antes),
          csvEscape(e.depois),
          csvEscape(e.motivo),
          csvEscape(e.versao),
          csvEscape(e.resultado),
        ].join(','),
      )
    }
    const blob = new Blob(['\ufeff' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `trilha-${superficie}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast({
      title: 'Trilha exportada',
      description: `${filtrados.length} evento(s), sem nome de pessoa (só ID) — padrão de sanitização.`,
    })
  }

  if (!podeVerTudo()) {
    return (
      <div className="container mx-auto max-w-5xl p-6">
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            A trilha de auditoria é leitura de governança — disponível para gestor e administrador.
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Trilha de auditoria</h1>
          <p className="text-sm text-muted-foreground">
            Quem fez, com qual papel, o que mudou, por quê e se deu certo.
          </p>
        </div>
        <Button variant="outline" onClick={onVoltar}>
          Voltar
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileSearch className="h-4 w-4" />
            Filtrar
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label htmlFor="sup">Superfície</Label>
              <Select value={superficie} onValueChange={setSuperficie}>
                <SelectTrigger id="sup">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todas</SelectItem>
                  {Object.keys(SUPERFICIE).map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="dias">Período</Label>
              <Select value={dias} onValueChange={setDias}>
                <SelectTrigger id="dias">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Últimas 24 horas</SelectItem>
                  <SelectItem value="7">Últimos 7 dias</SelectItem>
                  <SelectItem value="30">Últimos 30 dias</SelectItem>
                  <SelectItem value="90">Últimos 90 dias</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="ator">Quem ou qual pedido</Label>
              <Input
                id="ator"
                value={filtroAtor}
                onChange={(e) => setFiltroAtor(e.target.value)}
                placeholder="Nome, papel ou nº do pedido"
              />
            </div>
            <div className="flex items-end">
              <Button
                variant={soNegados ? 'default' : 'outline'}
                onClick={() => setSoNegados((v) => !v)}
                className="w-full"
              >
                {soNegados ? 'Mostrando só negadas' : 'Só ações negadas'}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={carregar} variant="outline" disabled={carregando}>
              <RefreshCw className={`mr-2 h-4 w-4 ${carregando ? 'animate-spin' : ''}`} />
              {carregando ? 'Carregando...' : 'Atualizar'}
            </Button>
            <Button onClick={exportar} disabled={filtrados.length === 0}>
              <Download className="mr-2 h-4 w-4" />
              Exportar CSV ({filtrados.length})
            </Button>
            <p className="text-xs text-muted-foreground">
              O CSV sai sem nome de pessoa (só o ID) — é o padrão de sanitização aprovado.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{filtrados.length} evento(s) no período</CardTitle>
        </CardHeader>
        <CardContent>
          {filtrados.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum evento com esses filtros.</p>
          ) : (
            <div className="max-h-[560px] overflow-auto rounded border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted">
                  <tr className="text-left">
                    <th className="px-2 py-1">Quando</th>
                    <th className="px-2 py-1">O que aconteceu</th>
                    <th className="px-2 py-1">Quem</th>
                    <th className="px-2 py-1">Campo</th>
                    <th className="px-2 py-1">De → Para</th>
                    <th className="px-2 py-1">Motivo</th>
                    <th className="px-2 py-1">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {filtrados.map((e) => (
                    <tr key={e.id} className="border-t align-top">
                      <td className="px-2 py-1 whitespace-nowrap text-xs">{dataHora(e.created)}</td>
                      <td className="px-2 py-1">
                        {ROTULO_ACAO[e.acao] || e.acao}
                        {e.pedido_id_ref ? (
                          <span className="block font-mono text-[10px] text-muted-foreground">
                            {e.pedido_id_ref}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-1 text-xs">
                        {e.ator_nome || '—'}
                        <span className="block text-muted-foreground">{e.ator_papel || '—'}</span>
                      </td>
                      {/* ACHADO DO TESTE DO CHAMPION (23/11): a coluna mostrava "—" em duas
                          situações MUITO diferentes, e parecia defeito nas duas:
                            (a) eventos de CRIAÇÃO, onde "campo" não se aplica — agora mostra
                                o que foi criado (o `depois` já carrega isso);
                            (b) eventos de EDIÇÃO ANTERIORES à correção da v0.0.206, que não
                                gravavam o campo — agora dizem que são registro antigo, em vez
                                de fingir que está vazio. Reescrever auditoria não é opção. */}
                      <td className="px-2 py-1 font-mono text-xs">
                        {e.campo ? (
                          e.campo
                        ) : e.acao === 'criar' || e.acao.startsWith('criar_') ? (
                          <span className="font-sans text-muted-foreground">
                            criação{e.depois ? `: ${valor(e.depois)}` : ''}
                          </span>
                        ) : e.acao === 'editar' ? (
                          <span
                            className="font-sans text-amber-700"
                            title="Evento gravado antes da correção de 23/11/2026, quando a auditoria não registrava o campo alterado"
                          >
                            registro antigo
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-1 text-xs">
                        {e.antes || e.depois ? (
                          <>
                            <span className="text-rose-800">{valor(e.antes)}</span>
                            {' → '}
                            <span className="text-emerald-800">{valor(e.depois)}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-1 text-xs">{valor(e.motivo)}</td>
                      <td className="px-2 py-1">
                        <Badge
                          className={
                            e.resultado === 'negado'
                              ? 'bg-rose-100 text-rose-900'
                              : e.resultado === 'sucesso' || e.resultado === 'permitido'
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-slate-100 text-slate-800'
                          }
                        >
                          {e.resultado || '—'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
