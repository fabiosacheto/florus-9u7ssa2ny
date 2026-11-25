/* T-F3-003 — Painel da proposta no Detalhe do Pedido (SPEC-3-002, onda 3).
   Fluxo do vendedor: abre o pedido → "Montar proposta" (blocos aprovados + tabela de
   produtos com preço vigente + investimento com componentes) → confere → marca como
   revisada. A proposta nasce RASCUNHO e nunca envia antes da revisão (RN-3.005/CA-3-008);
   o envio com registro é a SPEC-3-004.
   Condições de pagamento: padrão 80% no aceite / 20% no término (decisão do champion
   29/10/2026). Fora do padrão, a proposta fica "aguardando aprovação de gestor" — e o
   próprio vendedor não aprova (separação de funções).
   Pendências sempre nomeadas, com dono e o que bloqueia (CA-3-010). */
import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CheckCircle2, FileText, Loader2, Printer, ShieldCheck } from 'lucide-react'
import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import { papelAtual, podeVerTudo } from '@/lib/papeis'
import {
  CONDICOES_PADRAO,
  MOTIVO_MINIMO,
  ROTULO_ESTADO,
  corDoCondicoes,
  corDoEstado,
  fmtBRL,
  fmtData,
  linhagemTexto,
  parseJson,
  pendenciaLegivel,
  podeGerarVersao,
  type AmostraProposta,
  type CondicoesProposta,
  type LinhaProposta,
  type PendenciaProposta,
  type Proposta,
} from '@/lib/propostas'
import PropostaDocumento from './PropostaDocumento'

/** Erro do PocketBase vem estruturado: a mensagem útil está em data.<campo>.message. */
function mensagemDoErro(err: unknown): string {
  if (err instanceof ClientResponseError) {
    const dados = err.response as {
      message?: string
      data?: Record<string, { message?: string }>
    }
    if (dados?.data) {
      const primeiro = Object.values(dados.data)[0]
      if (primeiro?.message) return primeiro.message
    }
    if (dados?.message) return dados.message
    if (err.message) return err.message
  }
  return err instanceof Error ? err.message : 'Falha na operação'
}

const CONDICOES_VAZIAS: CondicoesProposta = {
  aceite_pct: CONDICOES_PADRAO.aceite_pct,
  termino_pct: CONDICOES_PADRAO.termino_pct,
  credito: 0,
  sinal_valor: 0,
  saldo_valor: 0,
  total: 0,
  padrao: CONDICOES_PADRAO,
  descricao: '',
}

export default function PropostaPainel({ pedidoId }: { pedidoId: string }) {
  const [propostas, setPropostas] = useState<Proposta[]>([])
  const [selecionada, setSelecionada] = useState<Proposta | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [montando, setMontando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  const [editandoCondicoes, setEditandoCondicoes] = useState(false)
  const [aceitePct, setAceitePct] = useState(String(CONDICOES_PADRAO.aceite_pct))
  const [credito, setCredito] = useState('0')
  const [motivoCondicoes, setMotivoCondicoes] = useState('')

  const [motivoAprovacao, setMotivoAprovacao] = useState('')
  // T-F3-004 — nova versão e rollback (RN-3.006 / RN-3.008)
  const [painelVersao, setPainelVersao] = useState<'' | 'nova' | 'rollback'>('')
  const [motivoVersao, setMotivoVersao] = useState('')
  // T-F3-004 (correção do teste humano 03/11): guarda TODAS as propostas do pedido e o
  // histórico é calculado por LINHAGEM. Antes a tabela listava as propostas de todas as
  // linhagens do pedido — no pedido de prova isso deu 25 linhas, empurrou o bloco de ações
  // para fora da tela e o champion não achou nem "Ações da proposta" nem o histórico.
  const [todasDoPedido, setTodasDoPedido] = useState<Proposta[]>([])
  // Amostras (correção do champion 30/10): conteúdo do documento, obrigatório para o aceite.
  // Emenda 23/11/2026 (pergunta do champion no teste da T-F3-006): o registro de envio
  // existia, mas só era consultável na tela "Envios" — ele tinha de lembrar qual proposta
  // e ir procurar. O histórico agora aparece AQUI, junto do documento que ele está olhando.
  const [enviosProposta, setEnviosProposta] = useState<
    {
      id: string
      envio_id: string
      documento_versao: number
      enviado_em: string
      canal: string
      destinatario: string
      estado: string
      confirmado_em: string
      confirmado_por: string
      contato_confirmacao: string
    }[]
  >([])

  const [editandoAmostras, setEditandoAmostras] = useState(false)

  // ===== T-F3-008 — VINCULAÇÃO DO PRODUTO, COM APROVAÇÃO (regra do champion 24/11/2026) =====
  // "é fundamental dar ao vendedor a possibilidade de vincular os produtos, desde que o
  //  Administrador ou Gestor aprove essa vinculação."
  // O sistema SUGERE (lista os aprovados do catálogo nesta linha), o vendedor escolhe aqui,
  // onde está trabalhando, e o vínculo só vale depois da aprovação — antes disso a proposta
  // fica bloqueada e diz por quê.
  const [itensPedido, setItensPedido] = useState<
    { id: string; produto: string; tamanho?: string; quantidade?: string; produto_id?: string }[]
  >([])
  const [vinculos, setVinculos] = useState<
    {
      id: string
      item_id: string
      produto_id: string
      produto_nome: string
      estado: string
      motivo: string
      sugerido_nome: string
      decidido_nome: string
      descricao_item: string
    }[]
  >([])
  const [catalogo, setCatalogo] = useState<{ produto_id: string; nome: string; linha: string }[]>(
    [],
  )
  const [escolha, setEscolha] = useState<Record<string, string>>({})
  const [motivoVinculo, setMotivoVinculo] = useState<Record<string, string>>({})
  const [salvandoVinculo, setSalvandoVinculo] = useState('')
  const [recarregarVinculos, setRecarregarVinculos] = useState(0)

  useEffect(() => {
    let ativo = true
    ;(async () => {
      try {
        const [ped, vinc, prods] = await Promise.all([
          pb
            .collection('pedidos')
            .getFirstListItem(`pedido_id = "${pedidoId}"`, { sort: '-versao,-created' }),
          pb.collection('vinculacoes').getFullList({
            filter: `pedido_id = "${pedidoId}"`,
            sort: '-created',
          }),
          pb.collection('produtos').getFullList({
            filter: `status = "aprovado" && substituido_por = ""`,
            sort: 'linha,nome',
          }),
        ])
        if (!ativo) return
        const p = (ped as { produtos?: unknown }).produtos
        const lista = Array.isArray(p) ? p : JSON.parse(String(p ?? '[]'))
        setItensPedido(Array.isArray(lista) ? lista : [])
        setVinculos(vinc as never)
        setCatalogo(prods as never)
      } catch {
        if (ativo) {
          setItensPedido([])
          setVinculos([])
        }
      }
    })()
    return () => {
      ativo = false
    }
  }, [pedidoId, recarregarVinculos])

  async function sugerirVinculo(itemId: string) {
    const produtoId = escolha[itemId]
    if (!produtoId) return
    setSalvandoVinculo(itemId)
    setErro('')
    setAviso('')
    try {
      await pb.collection('vinculacoes').create({
        pedido_id: pedidoId,
        item_id: itemId,
        produto_id: produtoId,
        estado: 'pendente_aprovacao',
        origem: 'escolha_vendedor',
      })
      setAviso(
        'Vinculação sugerida e gravada como PENDENTE — ela só passa a valer com a aprovação de um gestor ou administrador.',
      )
      setRecarregarVinculos((n) => n + 1)
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvandoVinculo('')
    }
  }

  async function decidirVinculo(id: string, acao: 'aprovar_vinculacao' | 'rejeitar_vinculacao') {
    const motivo = (motivoVinculo[id] || '').trim()
    if (motivo.length < 10) {
      setErro('A decisão sobre a vinculação exige motivo (mín. 10 caracteres).')
      return
    }
    setSalvandoVinculo(id)
    setErro('')
    setAviso('')
    try {
      await pb.collection('vinculacoes').update(id, { acao, motivo })
      setAviso(
        acao === 'aprovar_vinculacao'
          ? 'Vinculação aprovada — o produto já está na linha do pedido e a proposta pode ser montada.'
          : 'Vinculação rejeitada — a linha ficou livre para vincular outro produto.',
      )
      setRecarregarVinculos((n) => n + 1)
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvandoVinculo('')
    }
  }
  const [linhasAmostras, setLinhasAmostras] = useState<
    { produto_id: string; descricao: string; lote: string; validade: string; aprovada: boolean }[]
  >([])

  const carregar = useCallback(async () => {
    if (!pedidoId) return
    setCarregando(true)
    try {
      const lista = await pb.collection('propostas').getFullList<Proposta>({
        filter: `pedido_id = "${pedidoId}"`,
        sort: '-versao,-created',
      })
      const vigentes = lista.filter((p) => !p.substituido_por)
      setPropostas(vigentes)
      setTodasDoPedido(lista)
      setSelecionada((atual) => {
        if (atual) {
          // mantém a versão ABERTA mesmo quando ela é substituída (consulta do histórico)
          const ainda = lista.find((p) => p.id === atual.id)
          if (ainda) return ainda
        }
        return vigentes[0] || null
      })
      setErro('')
    } catch (e) {
      setErro('Não foi possível carregar as propostas deste pedido: ' + mensagemDoErro(e))
    } finally {
      setCarregando(false)
    }
  }, [pedidoId])

  useEffect(() => {
    carregar()
  }, [carregar])

  // Carrega os envios da proposta aberta (leitura pura da coleção `envios`).
  useEffect(() => {
    let ativo = true
    const num = selecionada?.proposta_id
    if (!num) {
      setEnviosProposta([])
      return
    }
    ;(async () => {
      try {
        const lista = await pb.collection('envios').getFullList({
          filter: `documento_id = "${num}"`,
          sort: '-created',
        })
        if (ativo) setEnviosProposta(lista as typeof enviosProposta)
      } catch {
        // Sem envio registrado (ou sem permissão de leitura) não é erro de tela.
        if (ativo) setEnviosProposta([])
      }
    })()
    return () => {
      ativo = false
    }
  }, [selecionada?.proposta_id])

  async function montar() {
    setMontando(true)
    setErro('')
    setAviso('')
    try {
      const nova = await pb.collection('propostas').create<Proposta>({
        pedido_id: pedidoId,
        motivo: 'Montagem da proposta a partir do pedido (T-F3-003)',
      })
      await carregar()
      const completa = await pb.collection('propostas').getOne<Proposta>(nova.id!)
      setSelecionada(completa)
      setAviso(
        `Proposta ${completa.proposta_id} montada como RASCUNHO — confira o documento e marque como revisada quando estiver pronto.`,
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setMontando(false)
    }
  }

  async function revisar() {
    if (!selecionada?.id) return
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'revisar',
        motivo: 'Revisão do vendedor concluída (T-F3-003)',
      })
      await carregar()
      setAviso(
        'Proposta revisada — pronta para envio. O envio com registro de destinatário entra na SPEC-3-004.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function abrirCondicoes() {
    const c = selecionada
      ? parseJson<CondicoesProposta>(selecionada.condicoes, CONDICOES_VAZIAS)
      : null
    setAceitePct(String(c ? c.aceite_pct : CONDICOES_PADRAO.aceite_pct))
    setCredito(String(c ? c.credito : 0))
    setMotivoCondicoes('')
    setEditandoCondicoes(true)
    setErro('')
    setAviso('')
  }

  async function salvarCondicoes() {
    if (!selecionada?.id) return
    const aceite = Number(aceitePct)
    if (isNaN(aceite) || aceite <= 0 || aceite >= 100) {
      setErro(
        'O percentual do aceite precisa ficar entre 1 e 99 — o restante vai no término da produção.',
      )
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'alterar_condicoes',
        aceite_pct: aceite,
        termino_pct: 100 - aceite,
        credito: Number(credito) || 0,
        motivo: motivoCondicoes || 'Alteração de condições de pagamento (T-F3-003)',
      })
      await carregar()
      setEditandoCondicoes(false)
      setAviso(
        aceite === CONDICOES_PADRAO.aceite_pct && (Number(credito) || 0) === 0
          ? 'Condições padrão da Florus restauradas (80% no aceite / 20% no término).'
          : 'Condições alteradas — a proposta fica aguardando aprovação de um gestor antes de poder ser enviada.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  async function aprovarCondicoes() {
    if (!selecionada?.id) return
    if (motivoAprovacao.trim().length < 10) {
      setErro('O motivo da aprovação precisa ter no mínimo 10 caracteres — ele fica na auditoria.')
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'aprovar_condicoes',
        motivo: motivoAprovacao.trim(),
      })
      await carregar()
      setMotivoAprovacao('')
      setAviso('Condições aprovadas — a proposta pode seguir para a revisão do vendedor.')
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function abrirAmostras() {
    const atuais = selecionada
      ? parseJson<AmostraProposta[]>(selecionada.amostras, [])
      : ([] as AmostraProposta[])
    const base =
      atuais.length > 0
        ? atuais.map((a) => ({ ...a }))
        : (parseJson<LinhaProposta[]>(selecionada?.produtos ?? '[]', []).map((l) => ({
            produto_id: l.produto_id || '',
            descricao: l.produto || '',
            lote: '',
            validade: '',
            aprovada: false,
          })) as {
            produto_id: string
            descricao: string
            lote: string
            validade: string
            aprovada: boolean
          }[])
    setLinhasAmostras(base)
    setEditandoAmostras(true)
    setErro('')
    setAviso('')
  }

  function mudarAmostra(i: number, campo: string, valor: string | boolean) {
    setLinhasAmostras((atual) => atual.map((a, idx) => (idx === i ? { ...a, [campo]: valor } : a)))
  }

  async function salvarAmostras() {
    if (!selecionada?.id) return
    const preenchidas = linhasAmostras.filter((a) => a.descricao.trim() || a.lote.trim())
    if (preenchidas.length === 0) {
      setErro(
        'Registre ao menos uma amostra com lote — a proposta só é aceita com a indicação das amostras aprovadas.',
      )
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      await pb.collection('propostas').update(selecionada.id, {
        acao: 'registrar_amostras',
        amostras: preenchidas,
        motivo: 'Registro das amostras enviadas ao cliente (T-F3-003)',
      })
      await carregar()
      setEditandoAmostras(false)
      setAviso(
        'Amostras registradas na proposta — o cliente indica no retorno assinado quais aprovou.',
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  /** T-F3-004 — nova versão: cria OUTRA proposta na linhagem, remontada do pedido + catálogo
      do momento (decisão do champion 02/11/2026); a atual fica substituída. */
  async function criarNovaVersao() {
    if (!selecionada?.id) return
    const m = motivoVersao.trim()
    if (m.length < 10) {
      setErro('O motivo da nova versão precisa ter no mínimo 10 caracteres — ele fica na trilha.')
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      const nova = await pb.collection('propostas').create<Proposta>({
        pedido_id: selecionada.pedido_id,
        versao_anterior: selecionada.proposta_id,
        motivo: m,
      })
      await carregar()
      const completa = await pb.collection('propostas').getOne<Proposta>(nova.id!)
      setSelecionada(completa)
      setPainelVersao('')
      setMotivoVersao('')
      setAviso(
        `Versão ${completa.versao} criada (${completa.proposta_id}), remontada com o catálogo de hoje. A ${selecionada.proposta_id} ficou guardada como substituída — confira e marque como revisada quando estiver pronto.`,
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  /** T-F3-004 — rollback: restaura o CONTEÚDO da última versão revisada, em versão nova. */
  async function voltarVersao() {
    if (!selecionada?.id) return
    const m = motivoVersao.trim()
    if (m.length < 10) {
      setErro('O motivo do rollback precisa ter no mínimo 10 caracteres — ele é o recibo.')
      return
    }
    setSalvando(true)
    setErro('')
    setAviso('')
    try {
      const nova = await pb.collection('propostas').create<Proposta>({
        pedido_id: selecionada.pedido_id,
        rollback_de: selecionada.proposta_id,
        motivo: m,
      })
      await carregar()
      const completa = await pb.collection('propostas').getOne<Proposta>(nova.id!)
      setSelecionada(completa)
      setPainelVersao('')
      setMotivoVersao('')
      setAviso(
        `Rollback feito: versão ${completa.versao} (${completa.proposta_id}) restaurada do conteúdo aprovado de ${completa.rollback_de}. A versão anterior ficou preservada como substituída.`,
      )
    } catch (e) {
      setErro(mensagemDoErro(e))
    } finally {
      setSalvando(false)
    }
  }

  function imprimir() {
    window.print()
  }

  if (!pedidoId) return null

  const pendencias = selecionada
    ? parseJson<PendenciaProposta[]>(selecionada.pendencias, [])
    : ([] as PendenciaProposta[])
  const bloqueios = pendencias.filter((p) => p.bloqueia_envio)
  const alertas = pendencias.filter((p) => !p.bloqueia_envio)
  const cond = selecionada
    ? parseJson<CondicoesProposta>(selecionada.condicoes, CONDICOES_VAZIAS)
    : null
  const ehAutorDaProposta = !!selecionada && selecionada.vendedor_id === pb.authStore.model?.id
  const podeAprovar = podeVerTudo() && !ehAutorDaProposta && papelAtual() !== ''
  const rascunho = selecionada?.estado === 'rascunho'
  const precisaAprovacao = selecionada?.condicoes_estado === 'aguardando_aprovacao'
  // Correção 03/11: abrir uma versão SUBSTITUÍDA pelo seletor é consulta — esconde as ações
  // que escrevem (revisar/condições/amostras) para não oferecer botão que será negado.
  const ehSubstituida = !!selecionada?.substituido_por
  // T-F3-004: decisões do champion 02/11/2026 — nova versão o dono/gestor/admin; rollback
  // gestor/admin. O servidor confere a matriz; aqui só não mostro o que vai ser negado.
  const podeNovaVersao = podeGerarVersao(selecionada) && (ehAutorDaProposta || podeVerTudo())

  // T-F3-004 — HISTÓRICO = a linhagem DESTA proposta, e só ela.
  // A raiz da linhagem é `proposta_origem` (vazio quando a própria proposta é a raiz).
  const raizSelecionada = selecionada ? selecionada.proposta_origem || selecionada.proposta_id : ''
  const historico = todasDoPedido
    .filter((p) => (p.proposta_origem || p.proposta_id) === raizSelecionada)
    .sort((a, b) => (b.versao || 1) - (a.versao || 1))

  // rollback só faz sentido quando existe versão que PASSOU pela revisão antes desta.
  const versaoAtual = selecionada?.versao || 1
  const podeRollback =
    !!selecionada &&
    podeVerTudo() &&
    historico.some(
      (p) =>
        (p.versao || 1) < versaoAtual &&
        (p.estado === 'revisada' || p.estado === 'enviada' || !!p.revisado_em),
    )

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <FileText className="h-4 w-4" />
          Proposta comercial
        </h3>
        {!selecionada && (
          <Button size="sm" onClick={montar} disabled={montando}>
            {montando ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                Montando…
              </>
            ) : (
              'Montar proposta'
            )}
          </Button>
        )}
      </div>

      {/* Emenda 30/10 — achado do teste do champion: os botões existiam, mas espremidos na
          linha do título, e passavam despercebidos ("não tem botão... ou eu não achei").
          Defeito de tela, não falta do recurso: as ações vão em bloco próprio, com o rótulo
          COMPLETO e uma linha dizendo onde clicar. */}
      {selecionada && (
        <div className="rounded-lg border-2 border-sky-300 bg-sky-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-900">
            Ações da proposta {selecionada.proposta_id}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="bg-white" onClick={imprimir}>
              <Printer className="mr-1 h-4 w-4" />
              Imprimir / Salvar PDF
            </Button>
            {rascunho && !ehSubstituida && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={abrirCondicoes}
                disabled={salvando || editandoCondicoes}
              >
                Alterar condições de pagamento
              </Button>
            )}
            {rascunho && !ehSubstituida && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={abrirAmostras}
                disabled={salvando || editandoAmostras}
              >
                Registrar amostras aprovadas
              </Button>
            )}
            {rascunho && !ehSubstituida && (
              <Button size="sm" onClick={revisar} disabled={salvando || bloqueios.length > 0}>
                {salvando ? 'Salvando…' : 'Marcar como revisada'}
              </Button>
            )}
          </div>
          {/* ACHADO DO TESTE (25/11/2026): os três botões de rascunho somem quando a proposta
              já está revisada, e quem abre a tela depois disso não encontra o que o roteiro
              mandou procurar ("não achei onde alterar condições"). Botão que some sem
              explicação parece funcionalidade ausente: aqui se diz o que aconteceu e onde
              está a ação válida para o estado ATUAL. */}
          {selecionada.estado === 'revisada' && !ehSubstituida && (
            <p className="mt-1.5 rounded bg-white/70 px-2 py-1 text-[11px] text-sky-900">
              <strong>Esta proposta já está revisada</strong> (estado “pronta para envio”). Por isso
              as ações de rascunho — alterar condições de pagamento, registrar amostras e marcar
              como revisada — não aparecem mais: elas agem sobre um documento em preparo. O próximo
              passo é <strong>enviar</strong> (menu Envios, no topo). Para mudar qualquer conteúdo
              desta proposta, use <strong>“Criar nova versão”</strong>, logo abaixo — a atual fica
              guardada como substituída, nada é apagado.
            </p>
          )}
          <p className="mt-1 text-[11px] text-sky-800">
            “Imprimir / Salvar PDF” abre a janela de impressão do navegador — escolha “Salvar como
            PDF” no destino. Alteração de condições fica pendente até um gestor aprovar. As amostras
            são registradas depois: primeiro o cliente aprova os valores desta proposta, só então a
            Florus gera e envia a amostra, e no aceite o cliente indica qual aprovou.
          </p>
        </div>
      )}

      {/* ===== T-F3-004 — VERSÕES DA PROPOSTA =====
          Correção do teste humano de 03/11: a tabela antiga listava as propostas de TODAS as
          linhagens do pedido (no pedido de prova deu 25 linhas, empurrando a tela) e o título
          "Histórico desta proposta" ficava longe do que ele mostra. Agora o histórico é só a
          linhagem desta proposta, a versão aberta aparece destacada e a tabela tem altura
          máxima com rolagem — nunca mais empurra o resto do painel. */}
      {selecionada && (
        <div className="rounded-lg border-2 border-violet-300 bg-violet-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-violet-900">
            Versões da proposta {selecionada.proposta_id}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="rounded bg-white px-2 py-0.5 font-mono text-xs text-violet-900">
              versão {selecionada.versao}
            </span>
            {linhagemTexto(selecionada) ? (
              <span className="text-xs text-violet-900">{linhagemTexto(selecionada)}</span>
            ) : (
              <span className="text-xs text-violet-900">primeira versão desta proposta</span>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {podeNovaVersao && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => {
                  setPainelVersao(painelVersao === 'nova' ? '' : 'nova')
                  setMotivoVersao('')
                  setErro('')
                  setAviso('')
                }}
                disabled={salvando}
              >
                Criar nova versão
              </Button>
            )}
            {podeRollback && (
              <Button
                variant="outline"
                size="sm"
                className="bg-white"
                onClick={() => {
                  setPainelVersao(painelVersao === 'rollback' ? '' : 'rollback')
                  setMotivoVersao('')
                  setErro('')
                  setAviso('')
                }}
                disabled={salvando}
              >
                Voltar para a última versão revisada
              </Button>
            )}
          </div>

          {podeNovaVersao && (
            <p className="mt-1 text-[11px] text-violet-800">
              “Criar nova versão” monta outra proposta com o pedido e o catálogo de hoje (preço
              vigente), mantendo as amostras e as condições desta como ponto de partida. Esta fica
              guardada como substituída — nada é apagado.
            </p>
          )}
          {podeRollback && (
            <p className="mt-1 text-[11px] text-violet-800">
              “Voltar para a última versão revisada” restaura o conteúdo da última versão que passou
              pela revisão, em versão nova e com recibo (quem, quando, de qual para qual e por quê).
            </p>
          )}

          {/* Envios desta proposta — emenda 23/11/2026. O dado é o mesmo da tela "Envios";
              aqui é onde ele faz falta: na hora de decidir sobre esta proposta. */}
          <div className="mt-2 rounded-md border border-slate-300 bg-white px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Envios desta proposta ({enviosProposta.length})
            </p>
            {enviosProposta.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Nenhum envio registrado. Depois de enviar o PDF ao cliente, registre o envio em
                <strong> Envios</strong>, no menu do topo.
              </p>
            ) : (
              <div className="mt-1.5 max-h-40 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-white">
                    <tr className="text-left text-muted-foreground">
                      <th className="py-1 pr-2">Envio</th>
                      <th className="py-1 pr-2">Versão</th>
                      <th className="py-1 pr-2">Enviado</th>
                      <th className="py-1 pr-2">Para / canal</th>
                      <th className="py-1">Recebimento</th>
                    </tr>
                  </thead>
                  <tbody>
                    {enviosProposta.map((e) => (
                      <tr key={e.id} className="border-t">
                        <td className="py-1 pr-2 font-mono">{e.envio_id}</td>
                        <td className="py-1 pr-2">v{e.documento_versao}</td>
                        <td className="py-1 pr-2">
                          {new Date(e.enviado_em).toLocaleString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-1 pr-2">
                          {e.destinatario} · {e.canal === 'email' ? 'e-mail' : 'WhatsApp'}
                        </td>
                        <td className="py-1">
                          {e.estado === 'confirmado' ? (
                            <span className="text-emerald-800">
                              Confirmado {new Date(e.confirmado_em).toLocaleDateString('pt-BR')}
                              {e.contato_confirmacao ? ' · ' + e.contato_confirmacao : ''}
                            </span>
                          ) : e.estado === 'falhou' ? (
                            <span className="text-rose-800">Falhou — reconciliação</span>
                          ) : (
                            <span className="text-amber-800">Enviado, sem confirmação</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {painelVersao === 'nova' && (
            <div className="mt-2 space-y-2 rounded-md border border-violet-300 bg-white px-3 py-2">
              <p className="text-sm font-medium text-violet-900">
                Nova versão de {selecionada.proposta_id} (versão {selecionada.versao + 1})
              </p>
              <Label className="text-xs">
                Motivo da nova versão (obrigatório, mínimo 10 caracteres)
              </Label>
              <Input
                value={motivoVersao}
                onChange={(e) => setMotivoVersao(e.target.value)}
                placeholder="Ex.: cliente pediu outro tamanho e o preço vigente mudou"
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={criarNovaVersao} disabled={salvando}>
                  {salvando ? 'Criando…' : 'Criar nova versão'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPainelVersao('')}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {painelVersao === 'rollback' && (
            <div className="mt-2 space-y-2 rounded-md border border-violet-300 bg-white px-3 py-2">
              <p className="text-sm font-medium text-violet-900">
                Voltar {selecionada.proposta_id} para a última versão revisada
              </p>
              <p className="text-xs text-muted-foreground">
                O conteúdo restaurado é o da última versão que passou pela revisão. O histórico
                inteiro continua disponível abaixo.
              </p>
              <Label className="text-xs">
                Motivo do rollback (obrigatório, mínimo 10 caracteres)
              </Label>
              <Input
                value={motivoVersao}
                onChange={(e) => setMotivoVersao(e.target.value)}
                placeholder="Ex.: a versão nova saiu com condição não aprovada — voltar à anterior"
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={voltarVersao} disabled={salvando}>
                  {salvando ? 'Restaurando…' : 'Restaurar versão'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPainelVersao('')}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {historico.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-semibold text-violet-900">
                Histórico desta proposta ({historico.length}{' '}
                {historico.length === 1 ? 'versão' : 'versões'})
              </p>
              <div className="mt-1 max-h-[190px] overflow-auto">
                <table className="w-full border-collapse text-[11px]">
                  <thead className="sticky top-0 bg-violet-50">
                    <tr className="text-left text-violet-900">
                      <th className="border-b px-1 py-0.5">Proposta</th>
                      <th className="border-b px-1 py-0.5">Versão</th>
                      <th className="border-b px-1 py-0.5">Estado</th>
                      <th className="border-b px-1 py-0.5">De onde veio</th>
                      <th className="border-b px-1 py-0.5">Substituída por</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historico.map((h) => (
                      <tr
                        key={h.id}
                        className={h.id === selecionada.id ? 'bg-violet-100 font-medium' : ''}
                      >
                        <td className="border-b px-1 py-0.5 font-mono">
                          {h.proposta_id}
                          {h.id === selecionada.id ? ' ← aberta' : ''}
                        </td>
                        <td className="border-b px-1 py-0.5">{h.versao}</td>
                        <td className="border-b px-1 py-0.5">{ROTULO_ESTADO[h.estado]}</td>
                        <td className="border-b px-1 py-0.5">{linhagemTexto(h) || '—'}</td>
                        <td className="border-b px-1 py-0.5 font-mono">
                          {h.substituido_por || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-[11px] text-violet-800">
                A versão aberta está destacada. Cada linha é uma versão do MESMO documento — nada é
                apagado: a que sai de cena fica “substituída” apontando para a que entrou.
              </p>
            </div>
          )}
        </div>
      )}

      {ehSubstituida && (
        <div className="rounded-md border border-neutral-300 bg-neutral-100 px-3 py-2 text-sm text-neutral-800">
          Você está vendo uma versão <strong>substituída</strong> (consulta). Ela continua aqui como
          histórico — para corrigir ou seguir, abra a versão vigente no seletor de versões.
        </div>
      )}

      {erro && (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {erro}
        </div>
      )}
      {aviso && (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {aviso}
        </div>
      )}

      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando propostas…</p>
      ) : !selecionada ? (
        <p className="text-sm text-muted-foreground">
          Este pedido ainda não tem proposta. Use “Montar proposta” — o sistema junta os blocos de
          conteúdo aprovados, a tabela de produtos com o preço vigente do catálogo e o investimento
          calculado (quando existir).
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="font-mono text-muted-foreground">{selecionada.proposta_id}</span>
            <Badge className={corDoEstado(selecionada.estado)}>
              {ROTULO_ESTADO[selecionada.estado]}
            </Badge>
            <span className="text-muted-foreground">
              versão {selecionada.versao} · emitida {fmtData(selecionada.data_proposta)} · válida
              até {fmtData(selecionada.validade_ate)} ({selecionada.validade_dias} dias)
            </span>
            {/* T-F3-004 (correção 03/11): o seletor mostra a LINHAGEM inteira — inclusive as
                versões substituídas —, senão a v2 "sumia" da lista e parecia que a numeração
                tinha pulado. Substituída entra marcada; escolher uma dela é só CONSULTA. */}
            {historico.length > 1 && (
              <Select
                value={selecionada.id}
                onValueChange={(id) => {
                  const p = todasDoPedido.find((x) => x.id === id)
                  if (p) setSelecionada(p)
                }}
              >
                <SelectTrigger className="ml-auto w-[210px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {historico.map((p) => (
                    <SelectItem key={p.id} value={p.id!}>
                      {p.proposta_id} — v{p.versao}
                      {p.substituido_por ? ' (substituída)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div
            className={
              'rounded-md border px-3 py-2 text-sm ' + corDoCondicoes(selecionada.condicoes_estado)
            }
          >
            <p className="font-medium">{cond?.descricao || 'Condições de pagamento'}</p>
            <p className="text-xs">
              Sinal {fmtBRL(cond?.sinal_valor)} · saldo {fmtBRL(cond?.saldo_valor)}
              {cond && cond.credito > 0 ? ` · crédito abatido ${fmtBRL(cond.credito)}` : ''}
            </p>
            {precisaAprovacao && (
              <div className="mt-2 space-y-2">
                <p className="text-xs font-medium">
                  Alteração fora do padrão Florus ({CONDICOES_PADRAO.aceite_pct}% no aceite /{' '}
                  {CONDICOES_PADRAO.termino_pct}% no término) — precisa da aprovação de um gestor.
                  {ehAutorDaProposta
                    ? ' Quem montou a proposta não aprova a própria alteração: peça a outro gestor.'
                    : ''}
                </p>
                {podeAprovar && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[280px] flex-1">
                      <Label className="text-xs">Motivo da aprovação (mín. 10 caracteres)</Label>
                      <Input
                        value={motivoAprovacao}
                        onChange={(e) => setMotivoAprovacao(e.target.value)}
                        placeholder="Ex.: negociação aprovada com o cliente em 29/10"
                      />
                    </div>
                    <Button size="sm" onClick={aprovarCondicoes} disabled={salvando}>
                      <ShieldCheck className="mr-1 h-4 w-4" />
                      Aprovar condições
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {editandoAmostras && (
            <div className="space-y-2 rounded-md border-2 border-emerald-300 bg-emerald-50 px-3 py-2">
              {/* A grade editável fica DENTRO da tabela do documento (abaixo). Antes ela vivia
                  aqui, longe da tabela que a pessoa enxerga — e o champion tentou digitar na
                  tabela do documento, que era só leitura ("não consegui mudar nenhum parâmetro",
                  30/10). Um lugar só para editar: o mesmo que o cliente recebe. */}
              <p className="text-sm font-semibold text-emerald-900">
                Amostras aprovadas — a proposta só é aceita pela Florus com esta indicação (ID ·
                descrição · lote · validade).
              </p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Altere ID, descrição, lote e validade{' '}
                <strong>na própria tabela do documento</strong>, mais abaixo; marque as aprovadas e
                clique em Salvar amostras.
              </p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white"
                  onClick={() => {
                    const el = document.getElementById('amostras-tabela')
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
                  }}
                >
                  Ir para a tabela de amostras
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditandoAmostras(false)}>
                  Concluir edição
                </Button>
              </div>
            </div>
          )}

          {editandoCondicoes && (
            <div className="space-y-2 rounded-md border-2 border-sky-300 bg-sky-50 px-3 py-2">
              <p className="text-sm font-medium text-sky-900">
                Condições de pagamento — padrão da Florus: {CONDICOES_PADRAO.aceite_pct}% no aceite
                da proposta e {CONDICOES_PADRAO.termino_pct}% no término da produção.
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <div>
                  <Label className="text-xs">% no aceite da proposta</Label>
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={aceitePct}
                    onChange={(e) => setAceitePct(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    O restante ({(100 - (Number(aceitePct) || 0)).toFixed(0)}%) vai no término da
                    produção.
                  </p>
                </div>
                <div>
                  <Label className="text-xs">Crédito a abater (R$)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={credito}
                    onChange={(e) => setCredito(e.target.value)}
                  />
                </div>
                <div>
                  <Label className="text-xs">Motivo da alteração (opcional)</Label>
                  <Input
                    value={motivoCondicoes}
                    onChange={(e) => setMotivoCondicoes(e.target.value)}
                    placeholder="Ex.: cliente pediu parcelamento diferente"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={salvarCondicoes} disabled={salvando}>
                  {salvando ? 'Salvando…' : 'Salvar condições'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditandoCondicoes(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {/* ===== T-F3-008 — VINCULAÇÃO DOS PRODUTOS DESTE PEDIDO =====
              Bloco próprio, com título e legenda: o vendedor trabalha AQUI, na linha que ele
              está olhando (regra do champion 23/11), e a decisão do gestor fica aqui também.
              Antes de vincular, a linha não tem preço — a proposta diz por quê. */}
          {itensPedido.length > 0 && (
            <div className="rounded-lg border-2 border-indigo-300 bg-indigo-50 px-3 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-indigo-900">
                Vinculação dos produtos deste pedido
              </p>
              <p className="mt-1 text-[11px] text-indigo-800">
                O sistema sugere, o vendedor escolhe o produto de cada linha e um{' '}
                <strong>gestor ou administrador aprova</strong>. Enquanto a vinculação não for
                aprovada, a linha fica sem preço na proposta.
              </p>
              <div className="mt-2 space-y-2">
                {itensPedido.map((item) => {
                  const doItem = vinculos.filter((v) => v.item_id === item.id)
                  const vigente = doItem.filter((v) => v.estado !== 'rejeitada')[0]
                  return (
                    <div key={item.id} className="rounded border bg-white px-2 py-1.5 text-sm">
                      <p className="font-medium">
                        {item.produto || '(sem descrição)'}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {item.tamanho ? `${item.tamanho} mL/g` : ''}
                          {item.quantidade ? ` · ${item.quantidade} un` : ''}
                        </span>
                      </p>
                      {vigente ? (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono text-neutral-600">{vigente.produto_id}</span>
                          <span>{vigente.produto_nome}</span>
                          {vigente.estado === 'aprovada' && (
                            <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-white">
                              aprovada por {vigente.decidido_nome || 'gestor'}
                            </span>
                          )}
                          {vigente.estado === 'pendente_aprovacao' && (
                            <span className="rounded bg-amber-500 px-1.5 py-0.5 text-white">
                              aguardando aprovação de gestor
                            </span>
                          )}
                          {vigente.estado === 'pendente_aprovacao' && (
                            <div className="mt-1 flex w-full flex-wrap items-end gap-2">
                              <div className="min-w-[240px] flex-1">
                                <Label className="text-[11px]">
                                  Motivo da decisão (mín. 10 caracteres)
                                </Label>
                                <Input
                                  value={motivoVinculo[vigente.id] || ''}
                                  onChange={(e) =>
                                    setMotivoVinculo((m) => ({
                                      ...m,
                                      [vigente.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Ex.: produto confere com o pedido do cliente"
                                />
                              </div>
                              <Button
                                size="sm"
                                onClick={() => decidirVinculo(vigente.id, 'aprovar_vinculacao')}
                                disabled={salvandoVinculo === vigente.id}
                              >
                                <ShieldCheck className="mr-1 h-4 w-4" />
                                Aprovar vinculação
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="bg-white"
                                onClick={() => decidirVinculo(vigente.id, 'rejeitar_vinculacao')}
                                disabled={salvandoVinculo === vigente.id}
                              >
                                Rejeitar
                              </Button>
                            </div>
                          )}
                          {vigente.estado === 'rejeitada' && vigente.motivo && (
                            <span className="text-red-700">rejeitada: {vigente.motivo}</span>
                          )}
                        </div>
                      ) : (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <select
                            className="min-w-[300px] flex-1 rounded border px-2 py-1 text-sm"
                            value={escolha[item.id] || ''}
                            onChange={(e) =>
                              setEscolha((m) => ({ ...m, [item.id]: e.target.value }))
                            }
                          >
                            <option value="">Escolha o produto do catálogo…</option>
                            {catalogo.map((p) => (
                              <option key={p.produto_id} value={p.produto_id}>
                                {p.produto_id} · {p.nome} ({p.linha})
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            onClick={() => sugerirVinculo(item.id)}
                            disabled={!escolha[item.id] || salvandoVinculo === item.id}
                          >
                            Vincular e enviar para aprovação
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {bloqueios.length > 0 && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
              <p className="font-medium">Pendências que bloqueiam o envio ({bloqueios.length}):</p>
              <ul className="list-disc pl-5">
                {bloqueios.map((p, i) => {
                  const r = pendenciaLegivel(p)
                  return (
                    <li key={i}>
                      {r.rotulo}
                      {r.dono ? <span className="text-xs"> — responsável: {r.dono}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {alertas.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">Pontos de atenção (não bloqueiam):</p>
              <ul className="list-disc pl-5">
                {alertas.map((p, i) => {
                  const r = pendenciaLegivel(p)
                  return (
                    <li key={i}>
                      {r.rotulo}
                      {r.dono ? <span className="text-xs"> — responsável: {r.dono}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {bloqueios.length === 0 && (
            <p className="flex items-center gap-1 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Sem pendências bloqueantes — esta proposta pode ser revisada e impressa.
            </p>
          )}

          {selecionada.estado === 'rascunho' && (
            <p className="text-xs text-muted-foreground">
              Enquanto for rascunho, a proposta não pode ser enviada: o envio só existe depois da
              revisão do vendedor (e, no sistema, a partir da SPEC-3-004).
            </p>
          )}

          <PropostaDocumento
            proposta={selecionada}
            amostrasEditaveis={
              editandoAmostras
                ? {
                    linhas: linhasAmostras,
                    onChange: mudarAmostra,
                    onAdicionar: () =>
                      setLinhasAmostras((atual) => [
                        ...atual,
                        { produto_id: '', descricao: '', lote: '', validade: '', aprovada: false },
                      ]),
                    onRemover: (i: number) =>
                      setLinhasAmostras((atual) => atual.filter((_, idx) => idx !== i)),
                    onSalvar: salvarAmostras,
                    onCancelar: () => setEditandoAmostras(false),
                    salvando,
                  }
                : undefined
            }
          />

          {/* Segunda porta de saída: o botão fica JUNTO do documento, que é onde a pessoa
              está olhando quando termina de conferir. */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-neutral-50 px-3 py-2">
            <p className="text-sm text-muted-foreground">
              Este é o documento que o cliente recebe. Imprima ou salve em PDF pelo navegador.
            </p>
            <Button variant="outline" size="sm" onClick={imprimir}>
              <Printer className="mr-1 h-4 w-4" />
              Imprimir / Salvar PDF
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Fonte:</span> {selecionada.fonte}
            {selecionada.investimento_estado
              ? ` · investimento: ${selecionada.investimento_estado}`
              : ' · investimento ainda não calculado'}
          </p>
        </div>
      )}
    </section>
  )
}
