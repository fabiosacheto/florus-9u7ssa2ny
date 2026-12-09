/* Formulário de Pedido — Vendedor
   - Título: Novo Pedido
   - Número do pedido: AAAAMMDD-SEQUÊNCIA (ex: 20260824-0001)
   - Seções: Dados do Cliente, Dados do Contato, Avaliação do Pedido (tabela
     dinâmica), Resumo de Investimento e Dados Complementares.
   - Trava do champion (2026-08-26): não alterar as seções até "Necessidade de
     investimento para esse projeto" sem ordem direta.
   - Emenda (2026-09-20): editar pedido existente cria NOVA VERSÃO — nunca
     sobrescreve. O original fica "Substituído pelo pedido X", com pedido_origem
     e versão para rastrear a linhagem e quantas vezes o pedido original foi
     alterado. Retry de falha de gravação mantém o mesmo número (não é nova versão).
   - T-F1-008 (2026-09-24): sessão expirada (401) preserva o rascunho com
     mensagem específica; guarda contra editar pedido já substituído;
     reconciliação visível se a marcação do original falhar.
   - Correção (2026-09-24, debug do teste do champion): "Complementar / Editar
     pedido" vindo do detalhe abria o formulário EM BRANCO (ternário sem efeito
     no useState inicial — ambos os ramos eram novoPedidoVazio). Agora o
     pedidoExistente é carregado pelo efeito como NOVA VERSÃO, com linhagem e
     novo número, exatamente como o caminho do aviso antecipado. */

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import TabelaProdutos, { ItemProduto, novaLinha } from './TabelaProdutos'
import Cotacao from './Cotacao'

import {
  carregarTentativa,
  limparTentativa,
  salvarTentativa,
  StatusTentativa,
  TentativaRecuperacao,
} from '@/lib/pedidoRecovery'

// T-F1-008: detecta sessão expirada (401) em falhas de gravação
function ehSessaoExpirada(err: unknown): boolean {
  return err instanceof ClientResponseError && err.status === 401
}

// ---------- Util: cálculo de tempo restante ----------
// Calcula o tempo restante até a data alvo. Se o dia alvo ainda não chegou no
// mês corrente, retorna intervalo "entre N e N+1 meses"; senão, "N meses".
function calcularTempoRestante(dataAlvo: string): string {
  if (!dataAlvo) return ''
  const hoje = new Date()
  const alvo = new Date(dataAlvo + 'T00:00:00')
  if (isNaN(alvo.getTime())) return ''
  const meses = (alvo.getFullYear() - hoje.getFullYear()) * 12 + (alvo.getMonth() - hoje.getMonth())
  if (alvo.getDate() < hoje.getDate()) {
    return `entre ${meses} e ${meses + 1} meses`
  }
  return `${meses} meses`
}

// ---------- Util: parse de valores brasileiros (R$ 1.234,56) ----------
function parseValor(valor: string): number {
  if (!valor) return NaN
  let s = valor.trim()
  s = s.replace(/[R$\s]/g, '') // remove R$, espaços
  s = s.replace(/\./g, '') // remove separador de milhar
  s = s.replace(',', '.') // vírgula vira ponto decimal
  const n = parseFloat(s)
  return isNaN(n) ? NaN : n
}

// ---------- Número do pedido: AAAAMMDD-SEQUÊNCIA ----------
function formatarDataPedido(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${dia}`
}

async function gerarProximoNumero(): Promise<string | null> {
  const hoje = formatarDataPedido(new Date())
  try {
    const regs = await pb.collection('pedidos').getFullList({
      filter: `pedido_id ~ "${hoje}"`,
      sort: '-pedido_id',
      perPage: 1,
    })
    // Debug 13/10 ("20261013-0NaN"): registros de prova com sufixo não numérico
    // (ex.: "TESTE") viravam NaN e o padStart gerava "0NaN" — número inválido
    // em silêncio. Sufixo não numérico NUNCA entra na sequência.
    //
    // CORREÇÃO DE INTEGRIDADE (18/11/2026): antes olhava só o maior número do dia e
    // somava 1, sem conferir se estava em uso. Dois envios simultâneos geravam o MESMO
    // número (9 números repetidos em 58 registros). Agora varre todos os registros do
    // dia — ATIVOS e ARQUIVADOS, porque número de pedido não se reutiliza — e confirma
    // que o candidato está livre. A trava final é do servidor (migration 0039).
    let maior = 0
    regs.forEach((r) => {
      const partes = String(r.pedido_id || '').split('-')
      if (partes.length === 2) {
        const n = parseInt(partes[1], 10)
        if (!isNaN(n) && n > maior) maior = n
      }
    })
    for (let tentativa = 0; tentativa < 20; tentativa++) {
      const candidato = `${hoje}-` + String(maior + 1).padStart(4, '0')
      const usados = await pb.collection('pedidos').getList(1, 1, {
        filter: `pedido_id = "${candidato}"`,
      })
      if (usados.totalItems === 0) return candidato
      maior += 1
    }
    return null
  } catch {
    return null
  }
}

// ---------- Tipos ----------
type EstadoPedido = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'

const estadoLabels: Record<EstadoPedido, string> = {
  rascunho: 'Rascunho',
  pendente: 'Pendente',
  revisao_necessaria: 'Revisão Necessária',
  pronto_para_atendimento: 'Pronto para Atendimento',
}

const estadoColors: Record<EstadoPedido, string> = {
  rascunho: 'bg-gray-100 text-gray-800',
  pendente: 'bg-yellow-100 text-yellow-800',
  revisao_necessaria: 'bg-orange-100 text-orange-800',
  pronto_para_atendimento: 'bg-green-100 text-green-800',
}

const MARCADOR_PENDENTE = '[PREENCHER]'

interface Pedido {
  id?: string
  pedido_id: string
  razao_social: string
  nome_fantasia: string
  cnpj: string
  inscricao_estadual: string
  site: string
  redes_sociais: string
  endereco_cep: string
  endereco_rua: string
  endereco_numero: string
  endereco_complemento: string
  endereco_bairro: string
  endereco_cidade: string
  endereco_estado: string
  contato_nome: string
  contato_cargo: string
  contato_celular: string
  contato_email: string
  eh_decisor: 'sim' | 'nao' | ''
  decisor_nome: string
  nome_projeto: string
  sobre_projeto: string
  produtos: ItemProduto[]
  data_pronto: string
  origem_contato: string
  estado: EstadoPedido
  vendedor_id: string
  substituido_por: string
  pedido_origem: string
  versao: number
}

function novoPedidoVazio(pedidoId: string): Pedido {
  return {
    pedido_id: pedidoId,
    razao_social: '',
    nome_fantasia: '',
    cnpj: '',
    inscricao_estadual: '',
    site: '',
    redes_sociais: '',
    endereco_cep: '',
    endereco_rua: '',
    endereco_numero: '',
    endereco_complemento: '',
    endereco_bairro: '',
    endereco_cidade: '',
    endereco_estado: '',
    contato_nome: '',
    contato_cargo: '',
    contato_celular: '+55 ',
    contato_email: '',
    eh_decisor: '',
    decisor_nome: '',
    nome_projeto: '',
    sobre_projeto: '',
    produtos: [novaLinha()],
    data_pronto: '',
    origem_contato: '',
    estado: 'rascunho',
    vendedor_id: '',
    substituido_por: '',
    pedido_origem: '',
    versao: 1,
  }
}

interface FormularioPedidoProps {
  pedidoExistente?: Pedido
  onSalvar?: (pedido: Pedido) => void
}

export default function FormularioPedido({ pedidoExistente, onSalvar }: FormularioPedidoProps) {
  const vendedorId = pb.authStore.model?.id || pedidoExistente?.vendedor_id || ''
  const [recuperacaoInicial] = useState<TentativaRecuperacao<Pedido> | null>(() =>
    !pedidoExistente ? carregarTentativa<Pedido>(vendedorId) : null,
  )
  // T-F1-008 (correção): o estado inicial é sempre vazio; o pedidoExistente é
  // carregado pelo efeito abaixo como NOVA VERSÃO (mesma regra do aviso antecipado).
  const [pedido, setPedido] = useState<Pedido>(() => novoPedidoVazio(''))
  const [numeroGerado, setNumeroGerado] = useState(Boolean(pedidoExistente))
  const [salvando, setSalvando] = useState(false)
  const [erros, setErros] = useState<Record<string, string>>({})
  const [statusTentativa, setStatusTentativa] = useState<StatusTentativa>(
    recuperacaoInicial?.status || 'rascunho',
  )
  const [proximaAcaoTentativa, setProximaAcaoTentativa] = useState(
    recuperacaoInicial?.proxima_acao || 'Continuar o preenchimento do pedido',
  )
  const [tentativas, setTentativas] = useState(recuperacaoInicial?.tentativas || 0)
  const [duplicidadeAviso, setDuplicidadeAviso] = useState<string | null>(null)
  // Registro original carregado para edição — a versão nova NUNCA é um "novo pedido":
  // não passa pelo alerta de duplicidade e marca o original como substituído ao enviar.
  const [versaoDe, setVersaoDe] = useState<Pedido | null>(null)
  const [clienteAvisos, setClienteAvisos] = useState<
    {
      id: string
      pedido_id: string
      estado: EstadoPedido
      nome_projeto?: string
      versao?: number
      substituido_por?: string
    }[]
  >([])
  const [buscandoCliente, setBuscandoCliente] = useState(false)
  const [carregandoPedido, setCarregandoPedido] = useState(false)
  // Tentativa pendente recuperada: o vendedor decide entre continuar ou começar em branco.
  const [tentativaPendente, setTentativaPendente] = useState<TentativaRecuperacao<Pedido> | null>(
    recuperacaoInicial,
  )
  async function solicitarNumeroPedido() {
    const num = await gerarProximoNumero()
    if (num) {
      setPedido((prev) => ({ ...prev, pedido_id: num }))
      setNumeroGerado(true)
      return
    }

    const mensagem = 'Não foi possível gerar um número seguro para o pedido. Tente novamente.'
    setErros((prev) => ({ ...prev, pedido_id: mensagem }))
    toast({ title: 'Número do pedido indisponível', description: mensagem, variant: 'destructive' })
  }

  useEffect(() => {
    if (!pedidoExistente && !numeroGerado) solicitarNumeroPedido()
  }, [pedidoExistente, numeroGerado])

  // T-F1-008 (correção): "Complementar / Editar pedido" vindo do detalhe carrega o
  // pedido como NOVA VERSÃO (linhagem + novo número), nunca abre em branco.
  const idExistente = pedidoExistente?.id
  useEffect(() => {
    if (!idExistente) return
    ;(async () => {
      // Só gera número se a carga SUCEDER — a guarda de versão pode bloquear.
      const carregado = await carregarPedidoExistente(idExistente)
      if (carregado) await solicitarNumeroPedido()
    })()
  }, [idExistente])

  // Continua uma tentativa pendente (escolha do vendedor no aviso do Novo Pedido).
  function continuarTentativa() {
    if (!tentativaPendente) return
    setPedido(tentativaPendente.pedido)
    setStatusTentativa(tentativaPendente.status)
    setProximaAcaoTentativa(tentativaPendente.proxima_acao)
    setTentativas(tentativaPendente.tentativas)
    setNumeroGerado(Boolean(tentativaPendente.pedido.pedido_id))
    // Restaura a linhagem: a versão recuperada continua substituindo o original.
    setVersaoDe(tentativaPendente.versao_de ? ({ ...tentativaPendente.versao_de } as Pedido) : null)
    setTentativaPendente(null)
    toast({
      title: 'Tentativa recuperada',
      description: tentativaPendente.proxima_acao,
    })
  }

  // Descarta a tentativa pendente e abre o formulário em branco.
  function descartarTentativa() {
    if (vendedorId) limparTentativa(vendedorId)
    setTentativaPendente(null)
    setNumeroGerado(false)
    toast({ title: 'Tentativa descartada', description: 'Novo pedido iniciado em branco.' })
  }

  // ---------- Alerta antecipado de cliente com pedidos ----------
  // Dispara quando o vendedor digita CNPJ completo ou Razão Social (3+ caracteres),
  // com debounce, ANTES de preencher o resto do cadastro.
  useEffect(() => {
    if (pedidoExistente || pedido.id) return
    const cnpj = pedido.cnpj.replace(/\D/g, '')
    const razao = pedido.razao_social.trim()
    const chave =
      cnpj.length === 14 ? `cnpj:${cnpj}` : razao.length >= 3 ? `razao:${razao.toLowerCase()}` : ''
    if (!chave) {
      setClienteAvisos([])
      return
    }
    const timer = setTimeout(async () => {
      setBuscandoCliente(true)
      try {
        // Apenas pedidos VIGENTES (não substituídos) são "abertos" para carregar:
        // versões antigas continuam no histórico da lista, mas não aqui.
        const filtroCliente = chave.startsWith('cnpj:')
          ? `cnpj = "${pedido.cnpj.trim()}"`
          : `razao_social = "${razao}"`
        const todos = await pb.collection('pedidos').getFullList({
          filter: `${filtroCliente} && substituido_por = ""`,
          sort: '-created',
        })
        setClienteAvisos(
          todos.map((t) => ({
            id: t.id,
            pedido_id: t.pedido_id,
            estado: t.estado,
            nome_projeto: t.nome_projeto,
            versao: t.versao,
            substituido_por: t.substituido_por,
          })),
        )
      } catch {
        setClienteAvisos([]) // consulta falhou: segue sem aviso; o envio revalida
      } finally {
        setBuscandoCliente(false)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [pedido.cnpj, pedido.razao_social, pedidoExistente, pedido.id])

  // Carrega um pedido existente (do detalhe ou do aviso antecipado) para edição —
  // vira nova versão ao enviar. Guarda contra pedido já substituído (T-F1-008).
  async function carregarPedidoExistente(id: string): Promise<boolean> {
    if (carregandoPedido) return false
    setCarregandoPedido(true)
    try {
      const reg = await pb.collection('pedidos').getOne(id)
      const p = reg as unknown as Pedido
      // T-F1-008: guarda de duplicidade de versão — nunca criar nova versão a partir
      // de um pedido já substituído (evita duas versões vigentes na mesma linhagem).
      if (p.substituido_por) {
        toast({
          title: 'Este pedido já foi substituído',
          description: `Ele foi alterado e virou o pedido ${p.substituido_por}. Edite a versão vigente para não criar duas versões do mesmo pedido.`,
          variant: 'destructive',
        })
        return false
      }
      setPedido({
        ...novoPedidoVazio(''),
        ...p,
        // Nova versão: novo número será gerado; linhagem herdada do original.
        id: undefined,
        pedido_id: '',
        pedido_origem: p.pedido_origem || p.pedido_id,
        versao: (p.versao || 1) + 1,
        // FIX tela branca (relato do champion 23/10, pedido legado 20261001-9001):
        // registros antigos podem ter produtos/condicoes/eventos_integracao NULL —
        // o spread ...p sobrescreve o array do formulário com null e o
        // pedido.produtos.filter() derruba o React em silêncio (root=0).
        // Normalização defensiva: campos de lista/objeto NUNCA ficam null no form.
        produtos:
          Array.isArray(p.produtos) && p.produtos.length > 0
            ? p.produtos
            : novoPedidoVazio('').produtos,
        condicoes: p.condicoes ?? '',
        eventos_integracao: Array.isArray(p.eventos_integracao) ? p.eventos_integracao : [],
      } as Pedido)
      setVersaoDe(p)
      setNumeroGerado(false)
      limparTentativa(vendedorId)
      setClienteAvisos([])
      toast({
        title: `Pedido ${p.pedido_id} carregado para edição`,
        description: 'Ao enviar, será criada uma nova versão com novo número.',
      })
      return true
    } catch {
      toast({
        title: 'Erro ao carregar pedido',
        description: 'Tente novamente.',
        variant: 'destructive',
      })
      return false
    } finally {
      setCarregandoPedido(false)
    }
  }

  // Preserva a tentativa atual enquanto não houver registro gravado.
  // Não roda enquanto houver tentativa pendente aguardando decisão do vendedor,
  // para não sobrescrever a tentativa guardada com o formulário em branco.
  // PROTEÇÃO EXTRA: nunca destrói uma tentativa guardada com dados usando um
  // formulário em branco (evita perda total se a carga falhar por qualquer motivo).
  useEffect(() => {
    if (!tentativaPendente && !pedidoExistente && !pedido.id && pedido.pedido_id && vendedorId) {
      const guardada = carregarTentativa<Pedido>(vendedorId)
      const formVazio =
        !pedido.razao_social?.trim() &&
        !pedido.nome_projeto?.trim() &&
        !pedido.contato_nome?.trim() &&
        !(pedido.produtos || []).some((p) => p.produto?.trim())
      if (guardada && formVazio) return
      salvarTentativa(
        vendedorId,
        pedido,
        statusTentativa,
        proximaAcaoTentativa,
        tentativas,
        versaoDe,
      )
    }
  }, [
    pedido,
    pedidoExistente,
    vendedorId,
    statusTentativa,
    proximaAcaoTentativa,
    tentativas,
    tentativaPendente,
    versaoDe,
  ])

  // ---------- Validação ----------

  // Valida formato de CNPJ (14 dígitos) — aceita com ou sem máscara
  function cnpjValido(cnpj: string): boolean {
    const digits = cnpj.replace(/\D/g, '')
    return digits.length === 14
  }

  // Valida e-mail simples
  function emailValido(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  }

  // Valida celular brasileiro com +55 (ex.: +55 11 99999-9999) — 11 dígitos (DDD + número)
  function celularValido(celular: string): boolean {
    const digits = celular.replace(/\D/g, '')
    // +55 (2) + DDD (2) + número (8 ou 9) = 12 ou 13 dígitos
    return digits.length === 12 || digits.length === 13
  }

  // Separa pendências (ausência) de revisões (formato inválido)
  // - pendencia: campo ausente -> estado `pendente`
  // - revisao: campo com formato inválido -> estado `revisao_necessaria`
  function validarCampos(): { pendencia: Record<string, string>; revisao: Record<string, string> } {
    const pendencia: Record<string, string> = {}
    const revisao: Record<string, string> = {}

    if (!pedido.razao_social.trim()) pendencia.razao_social = 'Informe a Razão Social'
    if (!pedido.contato_nome.trim()) pendencia.contato_nome = 'Informe o nome do contato'
    if (!celularValido(pedido.contato_celular)) {
      if (!pedido.contato_celular.trim() || pedido.contato_celular === '+55 ')
        pendencia.contato_celular = 'Informe o celular'
      else revisao.contato_celular = 'Celular em formato inválido (use +55 DDD número)'
    }
    if (pedido.cnpj.trim() && !cnpjValido(pedido.cnpj)) revisao.cnpj = 'CNPJ deve ter 14 dígitos'
    if (pedido.contato_email.trim() && !emailValido(pedido.contato_email))
      revisao.contato_email = 'E-mail em formato inválido'
    if (pedido.eh_decisor === 'nao' && !pedido.decisor_nome.trim())
      pendencia.decisor_nome = 'Informe quem é o decisor'
    const comProduto = pedido.produtos.filter((p) => p.produto.trim())
    if (comProduto.length === 0) pendencia.produtos = 'Informe pelo menos um produto'

    return { pendencia, revisao }
  }

  // Detecta possível duplicidade por pedido_id, CNPJ ou razão social, antes de criar um novo pedido.
  // Retorna o primeiro registro semelhante encontrado, 'indisponivel' em falha de consulta
  // ou null. Nunca cria segundo cadastro — a decisão é do vendedor no alerta.
  async function detectarDuplicidade(): Promise<
    { id: string; pedido_id: string } | 'indisponivel' | null
  > {
    const pedidoId = pedido.pedido_id.trim()
    const cnpj = pedido.cnpj.replace(/\D/g, '')
    const razao = pedido.razao_social.trim().toLowerCase()
    if (!pedidoId && !cnpj && !razao) return null

    try {
      const todos = await pb.collection('pedidos').getFullList({ sort: '-created' })
      // Ignora o próprio registro em edição
      const semelhante = todos.find((r) => {
        if (pedido.id && r.id === pedido.id) return false
        if (pedidoId && r.pedido_id === pedidoId) return true
        const rCnpj = (r.cnpj || '').replace(/\D/g, '')
        const rRazao = (r.razao_social || '').trim().toLowerCase()
        return (cnpj && rCnpj && rCnpj === cnpj) || (razao && rRazao && rRazao === razao)
      })
      return semelhante ? { id: semelhante.id, pedido_id: semelhante.pedido_id } : null
    } catch {
      return 'indisponivel'
    }
  }

  function registrarTentativa(status: StatusTentativa, proximaAcao: string, incrementar = false) {
    const novasTentativas = incrementar ? tentativas + 1 : tentativas
    setStatusTentativa(status)
    setProximaAcaoTentativa(proximaAcao)
    if (incrementar) setTentativas(novasTentativas)
    // Preserva a linhagem da versão em edição para a recuperação não tratá-la
    // como pedido novo no envio.
    salvarTentativa(vendedorId, pedido, status, proximaAcao, novasTentativas, versaoDe)
  }

  // Detecta sessão expirada/autenticação perdida antes de qualquer escrita
  function verificarSessao(): boolean {
    if (pb.authStore.isValid) return true
    registrarTentativa('falha_gravacao', 'Entrar novamente para tentar salvar o pedido', true)
    toast({
      title: 'Sessão expirada',
      description:
        'Entre novamente para tentar salvar. Seu rascunho permanece preservado, mesmo se fechar a aba.',
      variant: 'destructive',
    })
    return false
  }

  function dadosParaSalvar(estado: EstadoPedido) {
    return {
      ...pedido,
      // Debug 13/10 (400 "Cannot be blank" no Salvar Rascunho): o CREATE novo nunca
      // levava vendedor_id — o campo é required na coleção; rascunhos antigos só
      // existiam porque fluxos anteriores gravavam por outros caminhos. Sempre
      // carimbar o vendedor logado (a tentativa restaurada pode ter vindo sem ele).
      vendedor_id: pedido.vendedor_id || vendedorId,
      intencao: 'pedido de orçamento',
      empresa: pedido.razao_social || pedido.nome_fantasia || MARCADOR_PENDENTE,
      contato: pedido.contato_nome || MARCADOR_PENDENTE,
      produto: (pedido.produtos || []).some((p) => p.produto.trim())
        ? pedido.produtos
            .filter((p) => p.produto.trim())
            .map((p) => p.produto)
            .join('; ')
        : MARCADOR_PENDENTE,
      estado,
    }
  }

  async function salvarRascunho() {
    if (!verificarSessao()) return
    if (!pedido.pedido_id) {
      registrarTentativa('falha_gravacao', 'Gerar um número de pedido antes de salvar', true)
      return
    }
    setSalvando(true)
    try {
      const dados = dadosParaSalvar('rascunho')
      let id = pedido.id
      if (id) {
        await pb.collection('pedidos').update(id, dados)
      } else {
        const reg = await pb.collection('pedidos').create(dados)
        id = reg.id
      }
      // T-F1-009 debug (relato do champion): rascunho de uma NOVA VERSÃO precisa
      // marcar a anterior como substituída — sem isso ficam duas versões vigentes
      // na mesma linhagem e a alteração "some" (está na versão nova, não na antiga).
      if (versaoDe && !versaoDe.substituido_por) {
        try {
          await pb.collection('pedidos').update(versaoDe.id!, {
            estado: 'rascunho',
            substituido_por: pedido.pedido_id,
          })
        } catch (_) {
          // se a marcação falhar, o envio revalida e o aviso de reconciliação cobre
        }
      }
      const atualizado = { ...pedido, id, estado: 'rascunho' as const }
      setPedido(atualizado)
      setStatusTentativa('rascunho')
      setProximaAcaoTentativa('Retomar ou complementar o pedido salvo')
      limparTentativa(vendedorId)
      toast({ title: 'Rascunho salvo', description: `Pedido ${pedido.pedido_id} salvo` })
    } catch (err) {
      registrarTentativa('falha_gravacao', 'Tentar salvar o rascunho novamente', true)
      if (ehSessaoExpirada(err)) {
        toast({
          title: 'Sessão expirada',
          description:
            'Entre novamente para continuar. Seu rascunho permanece preservado, mesmo se fechar a aba.',
          variant: 'destructive',
        })
      } else {
        toast({
          title: 'Erro ao salvar',
          description:
            'A tentativa foi preservada. Clique novamente em Salvar Rascunho para tentar de novo.',
          variant: 'destructive',
        })
      }
    } finally {
      setSalvando(false)
    }
  }

  async function enviarPedido(confirmarNovoPedido = false) {
    if (!verificarSessao()) return
    if (!pedido.pedido_id) {
      registrarTentativa('falha_gravacao', 'Gerar um número de pedido antes de enviar', true)
      return
    }

    // 1. Valida presença (pendência) e formato (revisão) — pendência não bloqueia
    //    o envio: o pedido é gravado como `pendente` para não perder a tentativa.
    const { pendencia, revisao } = validarCampos()
    setErros({ ...pendencia, ...revisao })

    // 2. Verifica possível duplicidade antes de criar um novo pedido.
    //    Regra do champion (2026-09-18): o mesmo cliente pode ter vários pedidos —
    //    cliente repetido gera APENAS um alerta com confirmação, nunca um bloqueio.
    //    A proteção real contra duplicação continua no pedido_id único.
    const duplicado = await detectarDuplicidade()
    if (duplicado === 'indisponivel') {
      registrarTentativa('falha_gravacao', 'Verificar duplicidade novamente antes de enviar', true)
      toast({
        title: 'Não foi possível verificar duplicidade',
        description:
          'A tentativa foi preservada; tente novamente quando a consulta estiver disponível.',
        variant: 'destructive',
      })
      return
    }
    // Pedido carregado para edição (versaoDe) NÃO passa pelo alerta: é a evolução
    // do mesmo pedido, não um novo pedido — o alerta vale só para pedido novo.
    if (duplicado && !pedido.id && !confirmarNovoPedido && !versaoDe) {
      setDuplicidadeAviso(
        `Este cliente já tem o pedido ${duplicado.pedido_id}. É um novo pedido deste cliente?`,
      )
      setSalvando(false)
      return
    }
    setDuplicidadeAviso(null)

    const estadoFinal: EstadoPedido =
      Object.keys(pendencia).length > 0
        ? 'pendente'
        : Object.keys(revisao).length > 0
          ? 'revisao_necessaria'
          : 'pronto_para_atendimento'
    if (estadoFinal === 'pendente') {
      registrarTentativa('pendente', 'Completar os campos ausentes e reenviar o mesmo pedido')
    } else if (estadoFinal === 'revisao_necessaria') {
      registrarTentativa(
        'revisao_necessaria',
        'Corrigir os campos destacados e reenviar o mesmo pedido',
      )
    }

    setSalvando(true)
    try {
      // Versionamento (decisão do champion): editar pedido existente NUNCA sobrescreve —
      // grava um NOVO registro com novo número; o original fica "Substituído pelo pedido X".
      // O número novo já foi gerado ao carregar o pedido para edição; rascunho já gravado
      // (pedido.id definido) e retry de falha mantêm o mesmo número.
      const dados = {
        ...dadosParaSalvar(estadoFinal),
        pedido_id: pedido.pedido_id,
        pedido_origem: pedido.pedido_origem || '',
        versao: pedido.versao || 1,
      }

      let id: string
      if (pedido.id) {
        await pb.collection('pedidos').update(pedido.id, dados)
        id = pedido.id
      } else {
        const reg = await pb.collection('pedidos').create(dados)
        id = reg.id
      }

      // Marca o pedido original como substituído quando a nova versão é gravada.
      // T-F1-008: se a marcação falhar, tenta uma vez mais; se falhar de novo, avisa
      // VISIVELMENTE para reconciliação — nunca deixa duas versões vigentes em silêncio.
      if (versaoDe && !versaoDe.substituido_por) {
        let marcado = false
        for (let tentativaMark = 0; tentativaMark < 2 && !marcado; tentativaMark++) {
          try {
            await pb.collection('pedidos').update(versaoDe.id!, {
              estado: 'rascunho',
              substituido_por: pedido.pedido_id,
            })
            marcado = true
          } catch (_) {
            // nova tentativa abaixo; se as duas falharem, aviso visível
          }
        }
        if (!marcado) {
          toast({
            title: 'Atenção: reconciliação necessária',
            description: `O pedido ${versaoDe.pedido_id} não pôde ser marcado como substituído. Avise o gestor — o novo pedido ${pedido.pedido_id} foi gravado corretamente.`,
            variant: 'destructive',
          })
        }
      }

      const atualizado = { ...dados, id, estado: estadoFinal } as unknown as Pedido
      setPedido(atualizado)
      setVersaoDe(null)
      limparTentativa(vendedorId)
      toast({
        title: versaoDe ? `Nova versão enviada — ${pedido.pedido_id}` : 'Pedido enviado',
        description: versaoDe
          ? `Substitui o pedido ${versaoDe.pedido_id} — ${estadoLabels[estadoFinal]}`
          : `Pedido ${pedido.pedido_id} — ${estadoLabels[estadoFinal]}`,
      })
      onSalvar?.(atualizado)
    } catch (err) {
      registrarTentativa(
        'falha_gravacao',
        'Tentar enviar novamente; o mesmo pedido_id será reutilizado',
        true,
      )
      if (ehSessaoExpirada(err)) {
        toast({
          title: 'Sessão expirada',
          description:
            'Entre novamente para enviar. A tentativa foi preservada com o mesmo número de pedido.',
          variant: 'destructive',
        })
      } else {
        toast({
          title: 'Erro ao enviar',
          description: 'A tentativa foi preservada. Tente enviar novamente sem criar outro pedido.',
          variant: 'destructive',
        })
      }
    } finally {
      setSalvando(false)
    }
  }

  function set(campo: keyof Pedido, valor: string | number | null) {
    setPedido((p) => ({ ...p, [campo]: valor }))
    if (erros[campo])
      setErros((prev) => {
        const n = { ...prev }
        delete n[campo]
        return n
      })
  }

  // ---------- Helpers ----------

  function campo(
    id: string,
    label: string,
    campoNome: keyof Pedido,
    placeholder: string,
    opts?: { obrigatorio?: boolean; multiline?: boolean },
  ) {
    const obr = opts?.obrigatorio
    const cls = erros[campoNome] ? 'border-red-500' : ''
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>
          {label}
          {obr && ' *'}
        </Label>
        {opts?.multiline ? (
          <Textarea
            id={id}
            value={String(pedido[campoNome] ?? '')}
            onChange={(e) => set(campoNome, e.target.value)}
            placeholder={placeholder}
            className={cls}
          />
        ) : (
          <Input
            id={id}
            value={String(pedido[campoNome] ?? '')}
            onChange={(e) => set(campoNome, e.target.value)}
            placeholder={placeholder}
            className={cls}
          />
        )}
        {erros[campoNome] && <p className="text-sm text-red-500">{erros[campoNome]}</p>}
      </div>
    )
  }

  function campoNum(id: string, label: string, campoNome: keyof Pedido, placeholder: string) {
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="number"
          value={pedido[campoNome] != null ? String(pedido[campoNome]) : ''}
          onChange={(e) => set(campoNome, e.target.value)}
          placeholder={placeholder}
        />
      </div>
    )
  }

  // ---------- Render ----------
  return (
    <Card className="w-full max-w-3xl mx-auto">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Novo Pedido</CardTitle>
          <div className="flex items-center gap-2">
            <Badge className={estadoColors[pedido.estado]}>{estadoLabels[pedido.estado]}</Badge>
            <span className="text-sm font-mono text-muted-foreground">
              {pedido.pedido_id || '...'}
            </span>
          </div>
        </div>
        {/* Linhagem: de qual pedido esta versão veio e quantas alterações o original teve */}
        {pedido.pedido_origem && (
          <p className="mt-2 text-sm text-muted-foreground">
            Nova versão do pedido <span className="font-mono">{pedido.pedido_origem}</span>
            {pedido.nome_projeto?.trim() ? ` — ${pedido.nome_projeto.trim()}` : ''} —{' '}
            {pedido.versao > 2
              ? `o pedido original já foi alterado ${pedido.versao - 1} vezes`
              : 'primeira alteração do pedido original'}
            .
          </p>
        )}
        {erros.pedido_id && <p className="mt-2 text-sm text-red-500">{erros.pedido_id}</p>}
        {statusTentativa !== 'rascunho' && (
          <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Recuperação: {proximaAcaoTentativa}{' '}
            {tentativas > 0 ? `(tentativas: ${tentativas})` : ''}
          </p>
        )}
      </CardHeader>

      {/* Tentativa pendente: o vendedor decide entre continuar ou começar em branco */}
      {tentativaPendente && (
        <div className="mx-6 mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">
            Você tem uma tentativa pendente do pedido{' '}
            <span className="font-mono">
              {tentativaPendente.pedido.pedido_id || '(sem número)'}
            </span>
            {tentativaPendente.pedido.nome_projeto?.trim()
              ? ` — ${tentativaPendente.pedido.nome_projeto.trim()}`
              : ''}
          </p>
          <p className="mt-2">{tentativaPendente.proxima_acao}</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={continuarTentativa}>
              Continuar essa tentativa
            </Button>
            <Button size="sm" variant="outline" onClick={descartarTentativa}>
              Descartar e começar em branco
            </Button>
          </div>
        </div>
      )}

      <CardContent className="space-y-6">
        {/* ======== DADOS DO CLIENTE ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Cliente</h3>
          {campo('razao_social', 'Razão Social', 'razao_social', 'Razão social da empresa', {
            obrigatorio: true,
          })}
          {campo('nome_fantasia', 'Nome Fantasia', 'nome_fantasia', 'Nome fantasia')}
          {campo('cnpj', 'CNPJ', 'cnpj', '00.000.000/0000-00')}
          {campo('inscricao_estadual', 'Inscrição Estadual', 'inscricao_estadual', 'IE')}
          {campo('site', 'Site', 'site', 'https://…')}
          {campo('redes_sociais', 'Redes Sociais', 'redes_sociais', '@empresa')}

          {/* Alerta antecipado de cliente com pedidos vigentes */}
          {(clienteAvisos.length > 0 || buscandoCliente) && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {buscandoCliente ? (
                <p>Verificando pedidos deste cliente…</p>
              ) : (
                <>
                  <p className="font-medium">
                    Este cliente já tem {clienteAvisos.length} pedido(s) vigente(s):
                  </p>
                  <ul className="mt-2 space-y-1">
                    {clienteAvisos.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2">
                        <span>
                          <span className="font-mono">{a.pedido_id}</span>
                          {a.nome_projeto?.trim() ? ` — ${a.nome_projeto.trim()}` : ''}
                          {' · '}
                          {estadoLabels[a.estado as EstadoPedido]}
                          {a.versao && a.versao > 1
                            ? ` — editado ${(a.versao ?? 1) - 1} ${(a.versao ?? 1) - 1 === 1 ? 'vez' : 'vezes'}`
                            : ''}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => carregarPedidoExistente(a.id)}
                          disabled={carregandoPedido || salvando}
                        >
                          Carregar para editar
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </section>

        {/* ======== ENDEREÇO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Endereço</h3>
          {campo('endereco_cep', 'CEP', 'endereco_cep', '00000-000')}
          {campo('endereco_rua', 'Rua', 'endereco_rua', 'Rua, avenida…')}
          {campo('endereco_numero', 'Número', 'endereco_numero', 'Nº')}
          {campo('endereco_complemento', 'Complemento', 'endereco_complemento', 'Sala, andar…')}
          {campo('endereco_bairro', 'Bairro', 'endereco_bairro', 'Bairro')}
          {campo('endereco_cidade', 'Cidade', 'endereco_cidade', 'Cidade')}
          {campo('endereco_estado', 'Estado', 'endereco_estado', 'UF')}
        </section>

        {/* ======== DADOS DO CONTATO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Contato</h3>
          {campo('contato_nome', 'Nome', 'contato_nome', 'Nome do contato', { obrigatorio: true })}
          {campo('contato_cargo', 'Cargo', 'contato_cargo', 'Cargo')}
          {campo('contato_celular', 'Celular', 'contato_celular', '+55 11 99999-9999')}
          {campo('contato_email', 'E-mail', 'contato_email', 'email@empresa.com.br')}
          <div className="space-y-2">
            <Label>É o decisor?</Label>
            <div className="flex gap-4">
              {(['sim', 'nao'] as const).map((v) => (
                <label key={v} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="eh_decisor"
                    checked={pedido.eh_decisor === v}
                    onChange={() => set('eh_decisor', v)}
                  />
                  {v === 'sim' ? 'Sim' : 'Não'}
                </label>
              ))}
            </div>
          </div>
          {pedido.eh_decisor === 'nao' &&
            campo('decisor_nome', 'Quem é o decisor?', 'decisor_nome', 'Nome do decisor', {
              obrigatorio: true,
            })}
        </section>

        {/* ======== DADOS COMPLEMENTARES ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Dados Complementares</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="data_pronto">Data para o projeto estar pronto</Label>
              <Input
                id="data_pronto"
                type="date"
                value={pedido.data_pronto}
                onChange={(e) => set('data_pronto', e.target.value)}
              />
              {pedido.data_pronto && (
                <p className="text-sm text-muted-foreground">
                  Tempo restante: {calcularTempoRestante(pedido.data_pronto)}
                </p>
              )}
              {erros.data_pronto && <p className="text-sm text-red-500">{erros.data_pronto}</p>}
            </div>
            {campo(
              'origem_contato',
              'Como você chegou até a Florus?',
              'origem_contato',
              'Ex: Indicação, Google, Instagram...',
            )}
          </div>
        </section>

        {/* ======== SOBRE O PROJETO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Sobre o projeto</h3>
          <div className="text-sm text-muted-foreground space-y-2">
            <p>Peça para o cliente explicar sobre o projeto dele. Exemplos de perguntas:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Por que ele está lançando esse projeto?</li>
              <li>Qual perfil de cliente você deseja atender?</li>
              <li>Serão produtos mais premium ou mais populares?</li>
              <li>
                Que impacto você espera causar nos seus clientes quando eles usarem seus produtos
                pela primeira vez?
              </li>
              <li>
                O que fará com que seus clientes voltem a comprar de você depois de experimentarem
                seus produtos?
              </li>
              <li>Qual a linha de produtos inicial?</li>
              <li>O que essa linha de produtos pretende fazer pelo cliente?</li>
              <li>Qual a rotina para usar os produtos?</li>
              <li>Quais as marcas que serão seus principais concorrentes?</li>
              <li>Quais serão seus diferenciais em relação a seus principais concorrentes?</li>
            </ul>
          </div>
          {/* Nome do projeto — identifica o pedido (decisão do champion, 2026-09-21) */}
          <div className="space-y-2">
            <Label htmlFor="nome_projeto">Nome do Projeto</Label>
            <Input
              id="nome_projeto"
              value={pedido.nome_projeto}
              onChange={(e) => set('nome_projeto', e.target.value)}
              placeholder="Ex.: Linha facial 2026"
            />
          </div>
          {campo(
            'sobre_projeto',
            'Detalhes e objetivos do projeto',
            'sobre_projeto',
            'Descreva o objetivo do projeto, público-alvo, canais de venda, prazos e referências…',
            { multiline: true },
          )}
        </section>

        {/* ======== AVALIAÇÃO DO PEDIDO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Avaliação do Pedido</h3>
          <TabelaProdutos
            itens={pedido.produtos}
            onChange={(novosItens) => setPedido((p) => ({ ...p, produtos: novosItens }))}
          />
          {erros.produtos && <p className="text-sm text-red-500">{erros.produtos}</p>}
        </section>

        {/* ======== RESUMO DE INVESTIMENTO ======== */}
        <section className="space-y-3">
          <h3 className="text-base font-semibold border-b pb-1">
            Necessidade de investimento para esse projeto
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2">Produto</th>
                  <th className="text-right py-2">Objetivo de custo</th>
                  <th className="text-right py-2">Qtd</th>
                  <th className="text-right py-2">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {pedido.produtos
                  .filter((p) => p.produto && p.quantidade)
                  .map((item) => (
                    <tr key={item.id} className="border-b">
                      <td className="py-2">{item.produto || '—'}</td>
                      <td className="py-2 text-right">
                        {parseValor(item.objetivo_custo).toLocaleString('pt-BR', {
                          style: 'currency',
                          currency: 'BRL',
                        })}
                      </td>
                      <td className="py-2 text-right">{item.quantidade}</td>
                      <td className="py-2 text-right">
                        {
                          // T-F5-07: quantidade pode vir NÚMERO (pedido de API/migração) —
                          // `.replace` só existe em texto, e sem converter a tela quebrava inteira.
                          (
                            parseValor(item.objetivo_custo) *
                            (parseInt(String(item.quantidade).replace(/\D/g, ''), 10) || 0)
                          ).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                        }
                      </td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr className="border-t">
                  <td colSpan={3} className="py-2 text-right font-medium">
                    Total Geral
                  </td>
                  <td className="py-2 text-right font-semibold">
                    {pedido.produtos
                      .filter((p) => p.produto && p.quantidade)
                      .reduce((acc, p) => {
                        const custo = parseValor(p.objetivo_custo)
                        // T-F5-07: mesma correção — número ou texto, os dois funcionam
                        const qtd = parseInt(String(p.quantidade).replace(/\D/g, ''), 10)
                        return acc + (isNaN(custo) || isNaN(qtd) ? 0 : custo * qtd)
                      }, 0)
                      .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs italic text-muted-foreground">
            Nesse valor de investimento não está considerado o valor da embalagem.
          </p>
        </section>

        {/* ======== COTAÇÃO ======== */}
        {/* E2 (champion 18/10): a seleção da Cotação grava o produto da tabela no
            item da Avaliação (produto_id) — é o vínculo único com o catálogo. */}
        <Cotacao
          produtos={pedido.produtos}
          onSelecionarProduto={(itemProdutoId, produtoId) =>
            setPedido((p) => ({
              ...p,
              produtos: p.produtos.map((it) =>
                it.id === itemProdutoId ? { ...it, produto_id: produtoId } : it,
              ),
            }))
          }
          /* T-F2-005 (I5 do champion): serviços de acabamento marcados na Cotação
             persistem no item da Avaliação (com o pedido) — o motor de investimento
             os lê server-side. Lógica de custo da Cotação intocada (trava 16/09). */
          onServicosPorLinha={(itemProdutoId, servicos) =>
            setPedido((p) => ({
              ...p,
              produtos: p.produtos.map((it) =>
                it.id === itemProdutoId ? { ...it, servicos: servicos.join(',') } : it,
              ),
            }))
          }
          /* T-F2-005 (emenda do champion 20/10): Mão-de-Obra (fórmula travada) e
             Anvisa POR PRODUTO gravados no item ao confirmar a seleção — fecha a
             lacuna de persistência (MO 0 / Anvisa 0 no motor). Custo intocado. */
          onValoresPorLinha={(itemProdutoId, maoDeObra, anvisa) =>
            setPedido((p) => ({
              ...p,
              produtos: p.produtos.map((it) =>
                it.id === itemProdutoId ? { ...it, mao_de_obra: maoDeObra, anvisa } : it,
              ),
            }))
          }
        />

        {/* ======== AVISO DE DUPLICIDADE ======== */}
        {erros.duplicidade && (
          <div className="pt-1">
            <p className="text-sm text-red-500 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {erros.duplicidade}
            </p>
          </div>
        )}

        {/* ======== AVISO DE DUPLICIDADE COM CONFIRMAÇÃO ======== */}
        {duplicidadeAviso && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">{duplicidadeAviso}</p>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setDuplicidadeAviso(null)
                  enviarPedido(true)
                }}
                disabled={salvando}
              >
                Sim, é um novo pedido
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDuplicidadeAviso(null)}
                disabled={salvando}
              >
                Não, revisar
              </Button>
            </div>
          </div>
        )}

        {/* ======== AÇÕES ======== */}
        <div className="flex gap-3 pt-2 border-t">
          <Button variant="outline" onClick={salvarRascunho} disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar Rascunho'}
          </Button>
          <Button onClick={() => enviarPedido(false)} disabled={salvando}>
            {salvando ? 'Enviando...' : 'Enviar Pedido'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
