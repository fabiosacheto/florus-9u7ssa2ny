/* Detalhe do Pedido — Visão de leitura do vendedor
   - Mostra o pedido recebido sem solicitar novamente os dados já registrados
   - Distingue campos presentes de campos ausentes/inválidos (pendência/revisão)
   - Exibe a próxima ação sugerida (handoff) */

import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Pencil, Share2 } from 'lucide-react'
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
import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import { podeTrocarResponsavel } from '@/lib/papeis'
import { gerarProximoNumero } from '@/lib/numeroPedido'
import Investimento from './Investimento'
import PropostaPainel from './PropostaPainel'
import HandoffAreas from './HandoffAreas'

interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
}

interface Pedido {
  id?: string
  pedido_id: string
  razao_social: string
  nome_fantasia: string
  cnpj: string
  inscricao_estadual: string
  contato_nome: string
  contato_cargo: string
  contato_celular: string
  contato_email: string
  eh_decisor: 'sim' | 'nao' | ''
  decisor_nome: string
  endereco_rua: string
  endereco_numero: string
  endereco_complemento: string
  endereco_bairro: string
  endereco_cidade: string
  endereco_estado: string
  produtos: ItemProduto[]
  data_pronto: string
  origem_contato: string
  site: string
  redes_sociais: string
  estado: 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'
  vendedor_id: string
  nome_projeto?: string
  substituido_por?: string
  pedido_origem?: string
  versao?: number
  acesso_extra?: string[]
}

const estadoLabels: Record<Pedido['estado'], string> = {
  rascunho: 'Rascunho',
  pendente: 'Pendente',
  revisao_necessaria: 'Revisão Necessária',
  pronto_para_atendimento: 'Pronto para Atendimento',
}

const estadoColors: Record<Pedido['estado'], string> = {
  rascunho: 'bg-gray-100 text-gray-800',
  pendente: 'bg-yellow-100 text-yellow-800',
  revisao_necessaria: 'bg-orange-100 text-orange-800',
  pronto_para_atendimento: 'bg-green-100 text-green-800',
}

function formatarData(data?: string): string {
  if (!data) return '—'
  const d = new Date(data)
  if (isNaN(d.getTime())) return data
  return d.toLocaleDateString('pt-BR')
}

function validarCnpj(cnpj: string): boolean {
  return cnpj.replace(/\D/g, '').length === 14
}

function validarEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
}

function validarCelular(celular: string): boolean {
  if (!celular.trim() || celular === '+55 ') return false
  const digits = celular.replace(/\D/g, '')
  return digits.length === 12 || digits.length === 13
}

// T-F1-008: detecta sessão expirada (401) nas ações de governança
function ehSessaoExpirada(err: unknown): boolean {
  return err instanceof ClientResponseError && err.status === 401
}

interface DetalhePedidoProps {
  pedido: Pedido
  onEditar: () => void
  onVoltar?: () => void
}

export default function DetalhePedido({ pedido, onEditar, onVoltar }: DetalhePedidoProps) {
  // Emenda champion (28/09, 22:20 — bug achado no teste do Passo 1): versão histórica
  // (substituída) NÃO tem governança — rollback, redistribuição e compartilhamento
  // partem sempre da versão vigente; operar sobre histórico bifurcaria a linhagem.
  const podeGovernar = podeTrocarResponsavel() && !pedido.substituido_por
  // T-F1-009 debug: seletor real de usuários (mesmo padrão do modal do Pipe) —
  // o campo de ID manual era inutilizável e o clique sem ID retornava em silêncio.
  const [usuariosEquipe, setUsuariosEquipe] = useState<
    { id: string; nome: string; papel: string }[]
  >([])
  // T-F1-009 (emenda champion 28/09): trava anti-duplo-clique do rollback —
  // o champion clicou 4x por segurança e gerou 4 versões idênticas. Um rollback
  // é uma decisão de gestor: enquanto a operação não termina, o botão fica morto.
  const rollbackEmAndamento = useRef(false)
  // Espelho em estado para o botão reagir (useRef não re-renderiza).
  const [rollbackExecutando, setRollbackExecutando] = useState(false)
  useEffect(() => {
    if (!podeGovernar) return
    pb.collection('users')
      .getFullList<Array<{ id: string; name: string; email: string; role: string }>>({
        sort: 'name',
      })
      .then((us) =>
        setUsuariosEquipe(
          us
            .filter((u) => ['vendedor', 'gestor', 'admin'].includes(u.role || ''))
            .map((u) => ({ id: u.id, nome: u.name || u.email, papel: u.role || '' })),
        ),
      )
      .catch(() => setUsuariosEquipe([]))
  }, [podeGovernar])
  // Campos obrigatórios da entrada e o que falta (pendência) ou precisa revisão (formato)
  const pendencias: string[] = []
  const revisoes: string[] = []

  if (!pedido.razao_social?.trim()) pendencias.push('Razão Social')
  if (!pedido.contato_nome?.trim()) pendencias.push('Nome do contato')
  if (!validarCelular(pedido.contato_celular || '')) {
    if (!pedido.contato_celular?.trim() || pedido.contato_celular === '+55 ')
      pendencias.push('Celular')
    else revisoes.push('Celular (formato; use +55 DDD número)')
  }
  const comProduto = (pedido.produtos || []).filter((p) => p.produto?.trim())
  if (comProduto.length === 0) pendencias.push('Produto')

  if (pedido.cnpj?.trim() && !validarCnpj(pedido.cnpj)) revisoes.push('CNPJ (formato; 14 dígitos)')
  if (pedido.contato_email?.trim() && !validarEmail(pedido.contato_email))
    revisoes.push('E-mail (formato)')
  if (pedido.eh_decisor === 'nao' && !pedido.decisor_nome?.trim())
    pendencias.push('Quem é o decisor?')

  const tudoOk = pendencias.length === 0 && revisoes.length === 0

  function proximaAcao(): string {
    if (pedido.estado === 'pronto_para_atendimento' || tudoOk)
      return 'Pedido completo — encaminhar para a pipe/atendimento (próxima etapa: SPEC-1-002).'
    if (revisoes.length > 0)
      return 'Há campos com formato inválido — revisar antes de encaminhar. Nenhuma desqualificação automática.'
    return 'Há campos ausentes — complementar o pedido antes de encaminhar.'
  }

  return (
    <Card className="w-full max-w-3xl mx-auto">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>Pedido {pedido.pedido_id}</CardTitle>
            <p className="text-sm font-medium">
              {pedido.nome_projeto?.trim() || 'Projeto sem nome'}
            </p>
            <p className="text-sm text-muted-foreground">
              {pedido.nome_fantasia || pedido.razao_social || 'Sem cliente'}
            </p>
            {pedido.pedido_origem && (
              <p className="text-xs text-muted-foreground">
                Versão {pedido.versao ?? 1} do pedido{' '}
                <span className="font-mono">{pedido.pedido_origem}</span> —{' '}
                {pedido.versao && pedido.versao > 2
                  ? `o pedido original já foi alterado ${pedido.versao - 1} vezes`
                  : 'primeira alteração do pedido original'}
              </p>
            )}
            {pedido.substituido_por && (
              <p className="text-xs text-amber-700">
                Substituído pelo pedido <span className="font-mono">{pedido.substituido_por}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge className={estadoColors[pedido.estado]}>{estadoLabels[pedido.estado]}</Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* Emenda champion 28/09: em versão substituída, o banner de histórico
            domina a tela — o alerta de validação se refere àquela versão, não à vigente. */}
        {pedido.substituido_por && (
          <div className="rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <div className="font-semibold">
              ⚠️ Você está vendo uma versão antiga (histórico) — não é a versão vigente
            </div>
            <div className="mt-1">
              Este pedido foi alterado e virou o pedido{' '}
              <span className="font-mono font-semibold">{pedido.substituido_por}</span>. Abra a
              versão vigente na Lista de Pedidos para ver o estado atual e editar. Os alertas abaixo
              mostram como esta versão estava no momento em que foi gravada — eles ficam aqui para
              sempre, como histórico.
            </div>
          </div>
        )}

        {/* Resumo do handoff */}
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            tudoOk
              ? 'bg-green-50 border-green-200 text-green-800'
              : revisoes.length > 0
                ? 'bg-orange-50 border-orange-200 text-orange-800'
                : 'bg-yellow-50 border-yellow-200 text-yellow-800'
          }`}
        >
          <div className="font-medium">
            {tudoOk ? '✓ Pedido completo para atendimento' : 'Campos a tratar:'}
          </div>
          {pendencias.length > 0 && <div>• Ausentes (pendência): {pendencias.join(', ')}</div>}
          {revisoes.length > 0 && <div>• A revisar (formato): {revisoes.join(', ')}</div>}
          <div className="mt-1">{proximaAcao()}</div>
        </div>

        {/* Dados do cliente */}
        <section className="space-y-2">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Cliente</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <p>
              <span className="text-muted-foreground">Razão Social:</span>{' '}
              {pedido.razao_social || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Nome Fantasia:</span>{' '}
              {pedido.nome_fantasia || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">CNPJ:</span> {pedido.cnpj || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Inscrição Estadual:</span>{' '}
              {pedido.inscricao_estadual || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Site:</span> {pedido.site || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Redes Sociais:</span>{' '}
              {pedido.redes_sociais || '—'}
            </p>
          </div>
        </section>

        {/* Endereço */}
        <section className="space-y-2">
          <h3 className="text-base font-semibold border-b pb-1">Endereço</h3>
          <p className="text-sm">
            {[pedido.endereco_rua, pedido.endereco_numero, pedido.endereco_complemento]
              .filter(Boolean)
              .join(', ') || '—'}
            {[pedido.endereco_bairro, pedido.endereco_cidade, pedido.endereco_estado]
              .filter(Boolean)
              .join(' / ') && (
              <>
                {' '}
                —{' '}
                {[pedido.endereco_bairro, pedido.endereco_cidade, pedido.endereco_estado]
                  .filter(Boolean)
                  .join(' / ')}
              </>
            )}
          </p>
        </section>

        {/* Contato */}
        <section className="space-y-2">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Contato</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <p>
              <span className="text-muted-foreground">Nome:</span> {pedido.contato_nome || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Cargo:</span> {pedido.contato_cargo || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Celular:</span>{' '}
              {pedido.contato_celular || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">E-mail:</span> {pedido.contato_email || '—'}
            </p>
            <p>
              <span className="text-muted-foreground">É o decisor?:</span>{' '}
              {pedido.eh_decisor === 'sim' ? 'Sim' : pedido.eh_decisor === 'nao' ? 'Não' : '—'}
              {pedido.eh_decisor === 'nao' && pedido.decisor_nome
                ? ` (${pedido.decisor_nome})`
                : ''}
            </p>
          </div>
        </section>

        {/* Produtos / Avaliação */}
        <section className="space-y-2">
          <h3 className="text-base font-semibold border-b pb-1">Avaliação do Pedido</h3>
          {comProduto.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum produto informado.</p>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="text-left px-3 py-2 font-medium">Produto</th>
                    <th className="text-left px-3 py-2 font-medium">Tamanho</th>
                    <th className="text-right px-3 py-2 font-medium">Obj. Custo</th>
                    <th className="text-right px-3 py-2 font-medium">Qtd.</th>
                    <th className="text-left px-3 py-2 font-medium">Referência</th>
                  </tr>
                </thead>
                <tbody>
                  {comProduto.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td className="px-3 py-2">{p.produto}</td>
                      <td className="px-3 py-2">{p.tamanho || '—'}</td>
                      <td className="px-3 py-2 text-right">{p.objetivo_custo || '—'}</td>
                      <td className="px-3 py-2 text-right">{p.quantidade || '—'}</td>
                      <td className="px-3 py-2">{p.referencia || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Complementares */}
        <section className="space-y-2">
          <h3 className="text-base font-semibold border-b pb-1">Dados Complementares</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <p>
              <span className="text-muted-foreground">Data para o projeto estar pronto:</span>{' '}
              {formatarData(pedido.data_pronto)}
            </p>
            <p>
              <span className="text-muted-foreground">Como chegou até a Florus?:</span>{' '}
              {pedido.origem_contato || '—'}
            </p>
          </div>
        </section>

        {/* Governança: troca de responsável e compartilhamento (gestor/admin) */}
        {podeGovernar && (
          <section className="space-y-3">
            <h3 className="text-base font-semibold border-b pb-1">Governança do pedido (gestor)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="novo_resp">Trocar responsável (cliente do pedido)</Label>
                <Select
                  onValueChange={(uid) => {
                    if (!uid) return
                    const u = usuariosEquipe.find((x) => x.id === uid)
                    if (!u) return
                    pb.collection('pedidos')
                      .update(pedido.id!, {
                        vendedor_id: u.id,
                        motivo: 'Troca de responsável pelo gestor (detalhe do pedido)',
                      })
                      .then(() => {
                        toast({
                          title: 'Responsável atualizado',
                          description: `Pedido agora é de ${u.nome}. A troca foi registrada na auditoria.`,
                        })
                      })
                      .catch((err) => {
                        const msg =
                          err instanceof ClientResponseError && err.response?.message
                            ? err.response.message
                            : 'Somente o gestor pode trocar o responsável do pedido.'
                        toast({
                          title: ehSessaoExpirada(err) ? 'Sessão expirada' : 'Ação negada',
                          description: msg,
                          variant: 'destructive',
                        })
                      })
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Selecionar vendedor responsável" />
                  </SelectTrigger>
                  <SelectContent>
                    {usuariosEquipe.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.nome} ({u.papel})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="novo_acesso">Compartilhar com vendedor</Label>
                <Select
                  onValueChange={(uid) => {
                    if (!uid) return
                    const u = usuariosEquipe.find((x) => x.id === uid)
                    if (!u) return
                    const atuais = pedido.acesso_extra || []
                    if (atuais.includes(u.id)) {
                      toast({
                        title: 'Já compartilhado',
                        description: `${u.nome} já vê este pedido.`,
                      })
                      return
                    }
                    pb.collection('pedidos')
                      .update(pedido.id!, {
                        acesso_extra: [...atuais, u.id],
                        motivo: 'Compartilhamento concedido pelo gestor (detalhe do pedido)',
                      })
                      .then(() => {
                        toast({
                          title: 'Pedido compartilhado',
                          description: `${u.nome} agora vê este pedido.`,
                        })
                      })
                      .catch((err) => {
                        const msg =
                          err instanceof ClientResponseError && err.response?.message
                            ? err.response.message
                            : 'Somente o gestor pode compartilhar o pedido.'
                        toast({
                          title: ehSessaoExpirada(err) ? 'Sessão expirada' : 'Ação negada',
                          description: msg,
                          variant: 'destructive',
                        })
                      })
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Selecionar vendedor" />
                  </SelectTrigger>
                  <SelectContent>
                    {usuariosEquipe.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.nome} ({u.papel})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {(pedido.acesso_extra || []).length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Compartilhado com:{' '}
                    {(pedido.acesso_extra || [])
                      .map(
                        (uid) =>
                          usuariosEquipe.find((u) => u.id === uid)?.nome || 'usuário removido',
                      )
                      .join(', ')}
                  </p>
                )}
              </div>
            </div>

            {/* T-F1-009 — Rollback aprovado (CA-1-017, RN-1.015): restaura a última
                versão aprovada como NOVA versão (nunca apaga histórico). Motivo
                obrigatório; aprovador é o gestor logado; auditado server-side. */}
            <div className="space-y-2 md:col-span-2 border-t pt-3">
              <Label htmlFor="rollback_motivo">
                Rollback — restaurar a versão anterior deste pedido (motivo obrigatório)
              </Label>
              <Input
                id="rollback_motivo"
                placeholder="Ex.: proposta enviada com preço errado — restaurar conforme aprovado"
              />
              <Button
                variant="outline"
                onClick={async (ev) => {
                  // Trava anti-duplo-clique (emenda champion 28/09): um rollback só
                  // pode estar em execução por vez — cliques repetidos são ignorados.
                  if (rollbackEmAndamento.current) return
                  const input = ev.currentTarget.previousElementSibling as HTMLInputElement | null
                  const motivo = input?.value?.trim() || ''
                  if (motivo.length < 10) {
                    toast({
                      title: 'Motivo obrigatório',
                      description:
                        'Descreva em pelo menos 10 caracteres por que o rollback está sendo aprovado.',
                      variant: 'destructive',
                    })
                    return
                  }
                  rollbackEmAndamento.current = true
                  setRollbackExecutando(true)
                  try {
                    // 1. localizar a versão anterior da linhagem
                    const linhagem = pedido.pedido_origem || pedido.pedido_id
                    const todos = await pb.collection('pedidos').getFullList({
                      filter: `pedido_origem = "${linhagem}" || pedido_id = "${linhagem}"`,
                      sort: '-versao',
                    })
                    const anterior = todos
                      .filter(
                        (r) => r.id !== pedido.id && (r.versao || 1) === (pedido.versao || 1) - 1,
                      )
                      .sort((a, b) => (b.versao || 1) - (a.versao || 1))[0]
                    if (!anterior) {
                      toast({
                        title: 'Nenhuma versão anterior encontrada',
                        description:
                          'Este pedido é a primeira versão da linhagem — não há o que restaurar.',
                        variant: 'destructive',
                      })
                      return
                    }
                    // 2. gerar número para a nova versão (rollback)
                    const novoNumero = await gerarProximoNumero()
                    // 3. criar a nova versão copiando o conteúdo da anterior, marcada como rollback
                    const conteudo = { ...anterior }
                    delete conteudo.id
                    delete conteudo.created
                    delete conteudo.updated
                    delete conteudo.substituido_por
                    delete conteudo.collectionId
                    delete conteudo.collectionName
                    delete conteudo.expand
                    await pb.collection('pedidos').create({
                      ...conteudo,
                      pedido_id: novoNumero,
                      pedido_origem: linhagem,
                      versao: (pedido.versao || 1) + 1,
                      rollback_de: anterior.pedido_id,
                      motivo: motivo,
                      aprovador_rollback: pb.authStore.model?.email || '',
                    })
                    // 4. marcar a versão atual como substituída pela de rollback
                    await pb.collection('pedidos').update(pedido.id!, {
                      estado: 'rascunho',
                      substituido_por: novoNumero,
                    })
                    toast({
                      title: 'Rollback executado',
                      description: `Pedido ${novoNumero} criado restaurando a versão ${anterior.pedido_id}. Histórico preservado — registre a decisão.`,
                    })
                    onVoltar?.()
                  } catch (err) {
                    const msg =
                      err instanceof ClientResponseError && err.response?.message
                        ? err.response.message
                        : 'Somente o gestor pode executar rollback (e ele exige motivo).'
                    toast({
                      title: ehSessaoExpirada(err) ? 'Sessão expirada' : 'Ação negada',
                      description: msg,
                      variant: 'destructive',
                    })
                  } finally {
                    rollbackEmAndamento.current = false
                    setRollbackExecutando(false)
                  }
                }}
                disabled={rollbackExecutando}
              >
                {rollbackExecutando
                  ? 'Executando rollback...'
                  : 'Restaurar versão anterior (rollback)'}
              </Button>
              <p className="text-xs text-muted-foreground">
                O rollback cria uma nova versão com o conteúdo da anterior — nada é apagado
                (RN-1.015). Aprovação registrada com seu usuário e o motivo acima.
              </p>
            </div>
          </section>
        )}

        {/* ======== INVESTIMENTO DO PEDIDO (T-F2-005) — leitura gestor/admin ======== */}
        {podeGovernar && <Investimento pedidoId={pedido.pedido_id} />}

        {/* ======== PROPOSTA COMERCIAL (T-F3-003) — vendedor monta e revisa ========
            Versão substituída não monta proposta: a linhagem parte da versão vigente. */}
        {!pedido.substituido_por && <PropostaPainel pedidoId={pedido.pedido_id} />}

        {/* ======== ENCAMINHAMENTO PARA AS ÁREAS (T-F4-005) ========
            Pedido do champion em 04/12/2026: todas as áreas do documento de tipos de pedido.
            Versão substituída não encaminha: o pedido que vale é o vigente. */}
        {!pedido.substituido_por && <HandoffAreas pedidoId={pedido.pedido_id} />}

        {/* Ação — versão substituída não abre edição: o banner do topo já explica; sem redundância */}
        <div className="flex gap-3 pt-2 border-t">
          {!pedido.substituido_por && (
            <Button variant="outline" onClick={onEditar}>
              <Pencil className="h-4 w-4 mr-1" />
              Complementar / Editar pedido
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
