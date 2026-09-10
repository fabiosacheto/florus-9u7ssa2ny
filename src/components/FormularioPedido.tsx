/* Formulário de Pedido — Vendedor
   - Título: Novo Pedido
   - Número do pedido: AAAAMMDD-SEQUÊNCIA (ex: 20260824-0001)
   - Seções: Dados do Cliente, Dados do Contato, Endereço, Dados do Pedido
   - Campo "É o decisor?" condicional: se Não, mostra "Quem é o decisor?"
   - Salva rascunho, valida campos obrigatórios, suporta retomada */

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import pb from '@/lib/pocketbase/client'
import TabelaProdutos, { ItemProduto, novaLinha } from './TabelaProdutos'
import Cotacao from './Cotacao'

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

async function gerarProximoNumero(): Promise<string> {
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
    return `${prefixo}0001`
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
  // Sobre o projeto
  sobre_projeto: string
  // Tabela de produtos
  produtos: ItemProduto[]
  // Dados complementares
  data_pronto: string
  origem_contato: string
  site: string
  redes_sociais: string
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
  const [pedido, setPedido] = useState<Pedido>(() => pedidoExistente || novoPedidoVazio(''))
  const [numeroGerado, setNumeroGerado] = useState(!!pedidoExistente)
  const [salvando, setSalvando] = useState(false)
  const [erros, setErros] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!pedidoExistente && !numeroGerado) {
      gerarProximoNumero().then((num) => {
        setPedido((prev) => ({ ...prev, pedido_id: num }))
        setNumeroGerado(true)
      })
    }
  }, [pedidoExistente, numeroGerado])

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

  // Detecta possível duplicidade por CNPJ ou razão social, antes de criar um novo pedido.
  // Retorna o primeiro registro semelhante encontrado, ou null. Nunca cria segundo cadastro automaticamente.
  async function detectarDuplicidade(): Promise<{ id: string; pedido_id: string } | null> {
    const cnpj = pedido.cnpj.replace(/\D/g, '')
    const razao = pedido.razao_social.trim().toLowerCase()
    if (!cnpj && !razao) return null

    try {
      const todos = await pb.collection('pedidos').getFullList({
        filter: `estado != "rascunho"`,
        sort: '-created',
      })
      // Ignora o próprio registro em edição
      const semelhante = todos.find((r) => {
        if (pedido.id && r.id === pedido.id) return false
        const rCnpj = (r.cnpj || '').replace(/\D/g, '')
        const rRazao = (r.razao_social || '').trim().toLowerCase()
        return (cnpj && rCnpj && rCnpj === cnpj) || (razao && rRazao && rRazao === razao)
      })
      return semelhante ? { id: semelhante.id, pedido_id: semelhante.pedido_id } : null
    } catch {
      return null
    }
  }

  // Detecta sessão expirada/autenticação perdida antes de qualquer escrita
  function verificarSessao(): boolean {
    if (pb.authStore.isValid) return true
    toast({
      title: 'Sessão expirada',
      description: 'Sua sessão expirou. Entre novamente — seu rascunho está preservado.',
      variant: 'destructive',
    })
    return false
  }

  // ---------- Ações ----------

  async function salvarRascunho() {
    if (!verificarSessao()) return
    setSalvando(true)
    try {
      // Mapeia campos legados obrigatórios da coleção a partir dos campos novos
      const dados = {
        ...pedido,
        intencao: 'pedido de orçamento',
        empresa: pedido.razao_social || pedido.nome_fantasia || '',
        contato: pedido.contato_nome || '',
        produto: pedido.produtos[0]?.produto || '',
        estado: 'rascunho' as const,
      }
      if (pedido.id) {
        await pb.collection('pedidos').update(pedido.id, dados)
      } else {
        const reg = await pb.collection('pedidos').create(dados)
        setPedido((prev) => ({ ...prev, id: reg.id }))
      }
      toast({ title: 'Rascunho salvo', description: `Pedido ${pedido.pedido_id} salvo` })
    } catch {
      toast({
        title: 'Erro ao salvar',
        description: 'Não foi possível salvar o rascunho',
        variant: 'destructive',
      })
    } finally {
      setSalvando(false)
    }
  }

  async function enviarPedido() {
    // 1. Sessão válida?
    if (!verificarSessao()) return

    // 2. Valida presença (pendência) e formato (revisão)
    const { pendencia, revisao } = validarCampos()
    const todosErros = { ...pendencia, ...revisao }
    setErros(todosErros)
    if (Object.keys(pendencia).length > 0) {
      toast({
        title: 'Campos obrigatórios faltando',
        description: 'Preencha os campos destacados',
        variant: 'destructive',
      })
      return
    }

    // 3. Verifica possível duplicidade antes de criar um novo pedido
    const duplicado = await detectarDuplicidade()
    if (duplicado && !pedido.id) {
      setErros((prev) => ({
        ...prev,
        duplicidade: `Já existe um pedido semelhante (${duplicado.pedido_id}). Revise antes de enviar — não criamos um segundo cadastro automaticamente.`,
      }))
      toast({
        title: 'Possível duplicidade detectada',
        description: `Pedido ${duplicado.pedido_id} já existe com dados semelhantes. Revise antes de enviar.`,
        variant: 'destructive',
      })
      return
    }

    setSalvando(true)
    try {
      const estadoFinal = determinarEstado()
      // Mapeia campos legados obrigatórios da coleção a partir dos campos novos
      const dados = {
        ...pedido,
        intencao: 'pedido de orçamento',
        empresa: pedido.razao_social || pedido.nome_fantasia || '',
        contato: pedido.contato_nome || '',
        produto: pedido.produtos[0]?.produto || '',
        estado: estadoFinal,
      }
      if (pedido.id) {
        await pb.collection('pedidos').update(pedido.id, dados)
      } else {
        const reg = await pb.collection('pedidos').create(dados)
        setPedido((prev) => ({ ...prev, id: reg.id }))
      }
      toast({
        title: 'Pedido enviado',
        description: `Pedido ${pedido.pedido_id} — ${estadoLabels[estadoFinal]}`,
      })
      onSalvar?.({ ...pedido, estado: estadoFinal })
    } catch {
      toast({
        title: 'Erro ao enviar',
        description: 'Não foi possível enviar o pedido',
        variant: 'destructive',
      })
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
      </CardHeader>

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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campo('site', 'Site', 'site', 'www.empresa.com.br')}
            {campo(
              'redes_sociais',
              'Redes Sociais',
              'redes_sociais',
              '@empresa no Instagram, LinkedIn, etc.',
              { multiline: true },
            )}
          </div>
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

        {/* ======== AÇÕES ======== */}
        <div className="flex gap-3 pt-2 border-t">
          <Button variant="outline" onClick={salvarRascunho} disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar Rascunho'}
          </Button>
          <Button onClick={enviarPedido} disabled={salvando}>
            {salvando ? 'Enviando...' : 'Enviar Pedido'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
