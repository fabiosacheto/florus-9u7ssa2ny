/* Formulário de Pedido — Vendedor
   - Título: Novo Pedido
   - Número do pedido: AAAAMMDD-SEQUÊNCIA (ex: 20260824-0001)
   - Seções: Dados do Cliente, Dados do Contato, Endereço, Dados do Pedido
   - Campo "É o decisor?" condicional: se Não, mostra "Quem é o decisor?"
   - Salva rascunho, valida campos obrigatórios, suporta retomada
   - T-F1-002: recuperação de tentativa, pendência explícita, retry controlado
     e proteção do pedido_id em falha de consulta
   - Versionamento (decisão do champion, 2026-09-19): editar um pedido existente
     cria um NOVO pedido com novo número; o anterior fica marcado como
     "Substituído pelo pedido X", com pedido_origem e versão para rastrear a
     linhagem e quantas vezes o pedido original foi alterado. Retry de falha de
     gravação mantém o mesmo número (não é nova versão). */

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
// Calcula o tempo que falta até a data de conclusão, em meses (inteiros e meios)
function calcularTempoRestante(dataConclusao: string): string {
  if (!dataConclusao) return ''
  const alvo = new Date(dataConclusao + 'T00:00:00')
  if (isNaN(alvo.getTime())) return ''

  // Data de entrada do pedido = hoje (momento da criação)
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)

  if (alvo <= hoje) return 'prazo vencido'

  const diffMs = alvo.getTime() - hoje.getTime()
  const dias = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (dias < 30) {
    return `${dias} ${dias === 1 ? 'dia' : 'dias'}`
  }

  // Converter dias até meses (aprox. 30 dias/mês)
  const mesesInt = Math.floor(dias / 30)
  const extraDias = dias - mesesInt * 30

  // Exatamente N meses (sem dias extras): mostra só o número de meses
  if (extraDias === 0) {
    return `${mesesInt} ${mesesInt === 1 ? 'mês' : 'meses'}`
  }

  // Não exato: mostra o intervalo entre os meses
  return `entre ${mesesInt} e ${mesesInt + 1} meses`
}

// ---------- Util: parse de valor monetário brasileiro ----------
// Aceita "90", "90,00", "1.500,00", "R$ 1.500,00"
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
  const prefixo = `${hoje}-`

  try {
    const registros = await pb.collection('pedidos').getFullList({
      filter: `pedido_id ~ "${prefixo}"`,
      sort: '-pedido_id',
    })

    let maxSeq = 0
    registros.forEach((r) => {
      const partes = r.pedido_id.split('-')
      if (partes.length === 2) {
        const num = parseInt(partes[1], 10)
        if (!isNaN(num) && num > maxSeq) maxSeq = num
      }
    })

    const proxima = maxSeq + 1
    return `${prefixo}${String(proxima).padStart(4, '0')}`
  } catch {
    // Não reutiliza 0001 quando a consulta falha: isso poderia criar duplicidade.
    return null
  }
}

// ---------- Tipos ----------

type EstadoPedido = 'rascunho' | 'pendente' | 'revisao_necessaria' | 'pronto_para_atendimento'

interface Pedido {
  id?: string
  pedido_id: string
  // Dados do cliente
  razao_social: string
  nome_fantasia: string
  cnpj: string
  inscricao_estadual: string
  // Dados do contato
  contato_nome: string
  contato_cargo: string
  contato_celular: string
  contato_email: string
  eh_decisor: 'sim' | 'nao' | ''
  decisor_nome: string
  // Endereço
  endereco_cep: string
  endereco_rua: string
  endereco_numero: string
  endereco_complemento: string
  endereco_bairro: string
  endereco_cidade: string
  endereco_estado: string
  // Nome do projeto (identificação do pedido)
  nome_projeto: string
  // Sobre o projeto
  sobre_projeto: string
  // Tabela de produtos
  produtos: ItemProduto[]
  // Dados complementares
  data_pronto: string
  origem_contato: string
  site: string
  redes_sociais: string
  // Versionamento (linhagem do pedido)
  substituido_por: string
  pedido_origem: string
  versao: number
  // Meta
  estado: EstadoPedido
  vendedor_id: string
}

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

// Marcador para campos legados obrigatórios da coleção quando o dado real ainda
// não foi preenchido — permite salvar o pedido pendente sem falha silenciosa.
const MARCADOR_PENDENTE = 'Pendente de preenchimento'

const ESTADOS_BR = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
]

function novoPedidoVazio(pedidoId: string): Pedido {
  return {
    pedido_id: pedidoId,
    razao_social: '',
    nome_fantasia: '',
    cnpj: '',
    inscricao_estadual: '',
    contato_nome: '',
    contato_cargo: '',
    contato_celular: '+55 ',
    contato_email: '',
    eh_decisor: '',
    decisor_nome: '',
    nome_projeto: '',
    sobre_projeto: '',
    produtos: [novaLinha()],
    endereco_cep: '',
    endereco_rua: '',
    endereco_numero: '',
    endereco_complemento: '',
    endereco_bairro: '',
    endereco_cidade: '',
    endereco_estado: '',
    data_pronto: '',
    origem_contato: '',
    site: '',
    redes_sociais: '',
    substituido_por: '',
    pedido_origem: '',
    versao: 1,
    estado: 'rascunho',
    vendedor_id: pb.authStore.model?.id || '',
  }
}

// ---------- Componente ----------

interface FormularioPedidoProps {
  pedidoExistente?: Pedido
  onSalvar?: (pedido: Pedido) => void
}

export default function FormularioPedido({ pedidoExistente, onSalvar }: FormularioPedidoProps) {
  const vendedorId = pb.authStore.model?.id || pedidoExistente?.vendedor_id || ''
  const [recuperacaoInicial] = useState<TentativaRecuperacao<Pedido> | null>(() =>
    !pedidoExistente ? carregarTentativa<Pedido>(vendedorId) : null,
  )
  const [pedido, setPedido] = useState<Pedido>(() =>
    pedidoExistente || recuperacaoInicial ? novoPedidoVazio('') : novoPedidoVazio(''),
  )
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

  // Continua uma tentativa pendente (escolha do vendedor no aviso do Novo Pedido).
  function continuarTentativa() {
    if (!tentativaPendente) return
    setPedido(tentativaPendente.pedido)
    setStatusTentativa(tentativaPendente.status)
    setProximaAcaoTentativa(tentativaPendente.proxima_acao)
    setTentativas(tentativaPendente.tentativas)
    setNumeroGerado(Boolean(tentativaPendente.pedido.pedido_id))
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
          todos.map((r) => ({
            id: r.id,
            pedido_id: r.pedido_id,
            estado: r.estado,
            nome_projeto: r.nome_projeto || '',
            versao: r.versao || 1,
            substituido_por: r.substituido_por || '',
          })),
        )
      } catch {
        setClienteAvisos([]) // consulta falhou: segue sem aviso; envio revalida
      } finally {
        setBuscandoCliente(false)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [pedido.cnpj, pedido.razao_social, pedidoExistente, pedido.id])

  // Carrega um pedido existente (do aviso antecipado) para edição — vira nova versão ao enviar.
  async function carregarPedidoExistente(id: string) {
    if (carregandoPedido) return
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
        return
      }
      setPedido({
        ...novoPedidoVazio(''),
        ...p,
        // Nova versão: novo número será gerado; linhagem herdada do original.
        id: undefined,
        pedido_id: '',
        pedido_origem: p.pedido_origem || p.pedido_id,
        versao: (p.versao || 1) + 1,
      } as Pedido)
      setVersaoDe(p)
      setNumeroGerado(false)
      limparTentativa(vendedorId)
      setClienteAvisos([])
      toast({
        title: `Pedido ${p.pedido_id} carregado para edição`,
        description: 'Ao enviar, será criada uma nova versão com novo número.',
      })
    } catch {
      toast({
        title: 'Erro ao carregar pedido',
        description: 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setCarregandoPedido(false)
    }
  }

  // Preserva a tentativa atual na sessão enquanto não houver registro gravado.
  // Não roda enquanto houver tentativa pendente aguardando decisão do vendedor,
  // para não sobrescrever a tentativa guardada com o formulário em branco.
  useEffect(() => {
    if (!tentativaPendente && !pedidoExistente && !pedido.id && pedido.pedido_id && vendedorId) {
      salvarTentativa(vendedorId, pedido, statusTentativa, proximaAcaoTentativa, tentativas)
    }
  }, [
    pedido,
    pedidoExistente,
    vendedorId,
    statusTentativa,
    proximaAcaoTentativa,
    tentativas,
    tentativaPendente,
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

    // Ausência (pendência)
    if (!pedido.razao_social.trim()) pendencia.razao_social = 'Razão Social é obrigatória'
    if (!pedido.contato_nome.trim()) pendencia.contato_nome = 'Nome do contato é obrigatório'
    if (!pedido.contato_celular.trim() || pedido.contato_celular === '+55 ')
      pendencia.contato_celular = 'Celular é obrigatório'
    if (pedido.eh_decisor === 'nao' && !pedido.decisor_nome.trim())
      pendencia.decisor_nome = 'Informe quem é o decisor'
    // Pelo menos um produto com nome preenchido
    const comProduto = pedido.produtos.filter((p) => p.produto.trim())
    if (comProduto.length === 0) pendencia.produtos = 'Adicione pelo menos um produto'
    if (!pedido.data_pronto.trim())
      pendencia.data_pronto = 'Informe a data para o projeto estar pronto'
    if (comProduto.length > 0 && comProduto.some((p) => !p.objetivo_custo.trim())) {
      pendencia.objetivo_custo = 'Informe o objetivo de custo de cada produto'
    }

    // Formato inválido (revisão necessária) — nunca desqualifica
    if (pedido.cnpj.trim() && !cnpjValido(pedido.cnpj))
      revisao.cnpj = 'CNPJ inválido — informe 14 dígitos (ex.: 00.000.000/0001-00)'
    if (pedido.contato_email.trim() && !emailValido(pedido.contato_email))
      revisao.contato_email = 'E-mail inválido — verifique o formato'
    if (
      pedido.contato_celular.trim() &&
      pedido.contato_celular !== '+55 ' &&
      !celularValido(pedido.contato_celular)
    )
      revisao.contato_celular = 'Celular inválido — use +55 DDD número (ex.: +55 11 99999-9999)'

    return { pendencia, revisao }
  }

  function determinarEstado(): EstadoPedido {
    const { pendencia, revisao } = validarCampos()
    if (Object.keys(pendencia).length > 0) return 'pendente'
    if (Object.keys(revisao).length > 0) return 'revisao_necessaria'
    return 'pronto_para_atendimento'
  }

  // Detecta possível duplicidade por pedido_id, CNPJ ou razão social, antes de criar um novo pedido.
  // Retorna o primeiro registro semelhante encontrado, 'indisponivel' em falha de consulta
  // ou null. Nunca cria segundo cadastro automaticamente.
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
    salvarTentativa(vendedorId, pedido, status, proximaAcao, novasTentativas)
  }

  // Detecta sessão expirada/autenticação perdida antes de qualquer escrita
  function verificarSessao(): boolean {
    if (pb.authStore.isValid) return true
    registrarTentativa('falha_gravacao', 'Entrar novamente para tentar salvar o pedido', true)
    toast({
      title: 'Sessão expirada',
      description:
        'Entre novamente para tentar salvar. Seu rascunho permanece preservado nesta sessão.',
      variant: 'destructive',
    })
    return false
  }

  function dadosParaSalvar(estado: EstadoPedido) {
    return {
      ...pedido,
      intencao: 'pedido de orçamento',
      empresa: pedido.razao_social || pedido.nome_fantasia || MARCADOR_PENDENTE,
      contato: pedido.contato_nome || MARCADOR_PENDENTE,
      produto: pedido.produtos[0]?.produto || MARCADOR_PENDENTE,
      estado,
    }
  }

  // ---------- Ações ----------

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
          description: 'Entre novamente para continuar. Seu rascunho permanece preservado.',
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
          onChange={(e) => set(campoNome, e.target.value ? Number(e.target.value) : null)}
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
      {tentativaPendente && !pedidoExistente && (
        <div className="rounded-lg border border-blue-300 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          <p className="font-medium">
            Há um pedido em andamento —{' '}
            {tentativaPendente.pedido.nome_projeto?.trim() ||
              tentativaPendente.pedido.razao_social?.trim() ||
              'sem cliente identificado'}
            {tentativaPendente.pedido.pedido_id
              ? ` (pedido ${tentativaPendente.pedido.pedido_id})`
              : ''}
            .
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={continuarTentativa} disabled={salvando || carregandoPedido}>
              Continuar essa tentativa
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={descartarTentativa}
              disabled={salvando || carregandoPedido}
            >
              Descartar e começar em branco
            </Button>
          </div>
        </div>
      )}

      <CardContent className="space-y-8">
        {/* ======== DADOS DO CLIENTE ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Cliente</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campo('razao_social', 'Razão Social', 'razao_social', 'Ex: Florus Brasil Ltda', {
              obrigatorio: true,
            })}
            {campo('nome_fantasia', 'Nome Fantasia', 'nome_fantasia', 'Ex: Florus')}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campo('cnpj', 'CNPJ', 'cnpj', '00.000.000/0001-00')}
            {campo(
              'inscricao_estadual',
              'Inscrição Estadual',
              'inscricao_estadual',
              '000.000.000.000',
            )}
          </div>
          {/* Alerta antecipado: cliente já tem pedidos — permite carregar e editar sem refazer o cadastro */}
          {(buscandoCliente || clienteAvisos.length > 0) && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {buscandoCliente ? (
                <p className="font-medium">Verificando pedidos existentes do cliente...</p>
              ) : (
                <>
                  <p className="font-medium">
                    {clienteAvisos.length === 1
                      ? 'Este cliente já tem 1 pedido:'
                      : `Este cliente já tem ${clienteAvisos.length} pedidos:`}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {clienteAvisos.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2">
                        <span>
                          <span className="font-medium">
                            {a.nome_projeto?.trim() || 'Projeto sem nome'}
                          </span>{' '}
                          <span className="font-mono">{a.pedido_id}</span>{' '}
                          {estadoLabels[a.estado] || a.estado}
                          {(a.versao ?? 1) > 1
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
                  <p className="mt-2 text-xs">
                    Continuando o preenchimento, um novo pedido será criado normalmente.
                  </p>
                </>
              )}
            </div>
          )}
        </section>

        {/* ======== ENDEREÇO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Endereço</h3>
          <div className="grid grid-cols-[160px_1fr_120px] gap-4">
            <div className="space-y-2">
              <Label htmlFor="endereco_cep">CEP</Label>
              <Input
                id="endereco_cep"
                value={pedido.endereco_cep}
                onChange={(e) => {
                  // Máscara 00000-000: mantém só dígitos, no máx. 8
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 8)
                  const formatado =
                    digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits
                  set('endereco_cep', formatado)
                }}
                placeholder="00000-000"
                inputMode="numeric"
              />
            </div>
            {campo('endereco_rua', 'Rua / Av.', 'endereco_rua', 'Rua Exemplo')}
            {campo('endereco_numero', 'Número', 'endereco_numero', '123')}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {campo('endereco_complemento', 'Complemento', 'endereco_complemento', 'Sala 101')}
            {campo('endereco_bairro', 'Bairro', 'endereco_bairro', 'Centro')}
            {campo('endereco_cidade', 'Cidade', 'endereco_cidade', 'São Paulo')}
          </div>
          <div className="space-y-2">
            <Label htmlFor="endereco_estado">Estado</Label>
            <select
              id="endereco_estado"
              value={pedido.endereco_estado}
              onChange={(e) => set('endereco_estado', e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Selecione</option>
              {ESTADOS_BR.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* ======== DADOS DO CONTATO ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Dados do Contato</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campo('contato_nome', 'Nome', 'contato_nome', 'Nome da pessoa', { obrigatorio: true })}
            {campo('contato_cargo', 'Cargo', 'contato_cargo', 'Ex: Diretor Comercial')}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campo('contato_celular', 'Celular', 'contato_celular', '+55 11 99999-9999', {
              obrigatorio: true,
            })}
            {campo('contato_email', 'E-mail', 'contato_email', 'contato@empresa.com.br')}
          </div>

          {/* É o decisor? */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>É o decisor?</Label>
              <div className="flex gap-4 h-10 items-center">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="eh_decisor"
                    value="sim"
                    checked={pedido.eh_decisor === 'sim'}
                    onChange={() => set('eh_decisor', 'sim')}
                    className="accent-primary"
                  />
                  <span className="text-sm">Sim</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="eh_decisor"
                    value="nao"
                    checked={pedido.eh_decisor === 'nao'}
                    onChange={() => set('eh_decisor', 'nao')}
                    className="accent-primary"
                  />
                  <span className="text-sm">Não</span>
                </label>
              </div>
            </div>

            {pedido.eh_decisor === 'nao' && (
              <div className="space-y-2">
                <Label htmlFor="decisor_nome">Quem é o decisor? *</Label>
                <Input
                  id="decisor_nome"
                  value={pedido.decisor_nome}
                  onChange={(e) => set('decisor_nome', e.target.value)}
                  placeholder="Nome do decisor"
                  className={erros.decisor_nome ? 'border-red-500' : ''}
                />
                {erros.decisor_nome && <p className="text-sm text-red-500">{erros.decisor_nome}</p>}
              </div>
            )}
          </div>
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
              placeholder="Ex.: Linha facial — Coleção verão"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sobre_projeto">Detalhes e objetivos do projeto</Label>
            <Textarea
              id="sobre_projeto"
              value={pedido.sobre_projeto}
              onChange={(e) => set('sobre_projeto', e.target.value)}
              placeholder="Descreva aqui os detalhes e objetivos do projeto do cliente..."
              rows={6}
            />
          </div>
        </section>

        {/* ======== AVALIAÇÃO DO PEDIDO — TABELA DE PRODUTOS ======== */}
        <section className="space-y-4">
          <h3 className="text-base font-semibold border-b pb-1">Avaliação do Pedido</h3>
          <p className="text-sm text-muted-foreground">
            Informe os produtos que o cliente deseja. Cada linha é uma entrada independente —
            adicione um novo tamanho clicando em "Mesmo produto, novo tamanho".
            <br />
            <span className="text-xs italic">
              No objetivo de custo, não considerar o valor da embalagem.
            </span>
          </p>
          <TabelaProdutos
            itens={pedido.produtos}
            onChange={(novosItens) => setPedido((p) => ({ ...p, produtos: novosItens }))}
          />
          {erros.produtos && <p className="text-sm text-red-500">{erros.produtos}</p>}
          {erros.objetivo_custo && <p className="text-sm text-red-500">{erros.objetivo_custo}</p>}

          {/* Resumo de investimento */}
          <div className="mt-4 space-y-2">
            <h4 className="text-sm font-semibold">Necessidade de investimento para esse projeto</h4>
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="text-left px-3 py-2 font-medium">Produto</th>
                    <th className="text-left px-3 py-2 font-medium">Tamanho</th>
                    <th className="text-right px-3 py-2 font-medium">Obj. Custo</th>
                    <th className="text-right px-3 py-2 font-medium">Qtd.</th>
                    <th className="text-right px-3 py-2 font-medium">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {pedido.produtos
                    .filter((p) => p.objetivo_custo && p.quantidade)
                    .map((p) => {
                      const custo = parseValor(p.objetivo_custo)
                      const qtd = parseInt(p.quantidade.replace(/\D/g, ''), 10)
                      const subtotal = isNaN(custo) || isNaN(qtd) ? 0 : custo * qtd
                      return (
                        <tr key={p.id} className="border-t">
                          <td className="px-3 py-2">{p.produto || '—'}</td>
                          <td className="px-3 py-2">{p.tamanho || '—'}</td>
                          <td className="px-3 py-2 text-right">
                            {custo.toLocaleString('pt-BR', {
                              style: 'currency',
                              currency: 'BRL',
                            })}
                          </td>
                          <td className="px-3 py-2 text-right">{qtd}</td>
                          <td className="px-3 py-2 text-right font-medium">
                            {subtotal.toLocaleString('pt-BR', {
                              style: 'currency',
                              currency: 'BRL',
                            })}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted/50 font-semibold">
                    <td colSpan={4} className="px-3 py-2 text-right">
                      Total Geral
                    </td>
                    <td className="px-3 py-2 text-right">
                      {pedido.produtos
                        .filter((p) => p.objetivo_custo && p.quantidade)
                        .reduce((acc, p) => {
                          const custo = parseValor(p.objetivo_custo)
                          const qtd = parseInt(p.quantidade.replace(/\D/g, ''), 10)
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
          </div>
        </section>

        {/* ======== COTAÇÃO ======== */}
        <Cotacao produtos={pedido.produtos} />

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
