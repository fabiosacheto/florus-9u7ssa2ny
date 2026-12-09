/* Cotação — Tabela derivada da Avaliação do Pedido
   - Para cada linha de produto da Avaliação, mostra ANTES a linha do cliente
     (o que ele pediu: descrição, tamanho, objetivo de custo, quantidade)
     e, embaixo, a SUGESTÃO de produtos da tabela de custos compatíveis com a
     descrição digitada, ordenados pela proximidade do objetivo de custo.
   - O vendedor seleciona o produto mais próximo; a linha da cotação é calculada
     com o produto selecionado.
   - Cálculo do custo unitário:
       custo_unitario = (valor_kg / 1000) * tamanho_embalagem + mao_de_obra
       mao_de_obra = coluna G (até 300 mL) ou coluna H (mais que 300 mL)
   - Fonte: src/data/tabela-custos.json (Tabela de Preços jan-2025) */

import { useEffect, useMemo, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import tabelaCustos from '@/data/tabela-custos.json'

interface ItemProduto {
  id: string
  produto: string
  tamanho: string
  objetivo_custo: string
  quantidade: string
  referencia: string
}

interface ProdutoTabela {
  id: string
  descricao: string
  valor_kg: number
  minimo_kg: number
  anvisa: number
  mao_obra_ate_300ml: number
  mao_obra_mais_300ml: number
}

/* Produtos de PERFUMARIA: custo da tabela já inclui a fragrância do cliente.
   Coluna separada da tabela geral — emenda champion 07/10/2026. */
interface ProdutoPerfumaria {
  id: string
  descricao: string
  valor_kg: number
  minimo_kg: number
  anvisa: number
  mao_obra_faixas: Record<string, number>
}

interface Industrializacao {
  faturamento_minimo: number
  anvisa: number
  mao_de_obra: Record<string, Record<string, number>>
  bases: Record<string, number>
  // IDs reais da Tabela jan-2025 (considerações do champion 14/10: a linha usa o ID
  // da tabela, não rótulo interno) — MO do tipo e bases Premium/Standard/Popular.
  ids_fonte?: {
    mao_de_obra?: Record<string, string>
    bases?: Record<string, string>
  }
}

interface Sugestao {
  idx: string
  produto: ProdutoTabela
  score: number
  custoUnitario: number | null
}

interface SugestaoIndustrializacao {
  nivel: string
  custoUnitario: number
}

// Emenda champion (12/10/2026): sugestão completa de Industrialização —
// base + fragrância (US$/kg → R$ pelo câmbio confirmado) + % + serviços de
// acabamento marcados pelo vendedor. Custo = base×(1−%) + fragrância + MO + serviços.
interface OpcaoIndustrializacao {
  rotulo: string
  base: string
  // ID real do item de Mão-de-Obra do tipo na Tabela jan-2025 (ex.: perfume = 13650)
  idTabela: string
  // ID real da base usada na opção (Premium = 13654, Standard = 13655, Popular = 13656)
  idBaseTabela: string
  baseKg: number
  usdFrag: number
  conc: number
  concPresumida: boolean
  custoFlorus: number
  custoFrag: number
  custoTotal: number
  // F2 (champion 13/10): "Cliente fornece a fragrância" — a fragrância sai do custo
  // Florus (cliente envia); a linha da Cotação usa o TOTAL Florus e anota em Sobre o projeto.
  fragCliente?: boolean
}

interface ServicoAcabamento {
  id: string
  descricao: string
  mao_obra: number
}

// Câmbio governado (champion 12/10): valor INDICADO com fonte/data — o vendedor
// confirma ou digita outro antes do cálculo. Nunca automático, nunca inventado.
const CAMBIO_FONTE = 'R$ 4,99 · comercial 12/10/2026 (Renova/Wise/Valor)'
const CAMBIO_VALOR = 4.99
const CAMBIO_IDADE_DIAS = 0 // dias desde a data do câmbio indicado

// Padrões de concentração por tipo (champion 12/10: o cliente raramente declara o %
// — o sistema PRESUME e mostra que presumiu; o % informado na descrição sempre vence).
const CONC_PADRAO: Record<string, number> = {
  perfume: 0.2,
  body_splash: 0.1,
  aromatizador: 0.1,
}

// Faixa de QUALIDADE ALTA definida pelo champion (12/10): fragrância US$ 80–110/kg
// com concentração 18–25%. Referência de sugestão: centro da faixa.
const QUALIDADE_ALTA = { usd_min: 80, usd_max: 110, conc_min: 0.18, conc_max: 0.25, usd_ref: 95 }

// Limiar do alerta definido pelo champion (07/10): objetivo 35% ABAIXO do custo da
// tabela de Perfumaria → alerta e sugerir Industrialização (Premium/Standard/Popular).
const LIMIAR_ABAIXO = 0.35

const PERFUMARIA: ProdutoPerfumaria[] = tabelaCustos.perfumaria ?? []
const INDUSTRIALIZACAO = tabelaCustos.industrializacao ?? null

function formatarMoeda(v: number | null): string {
  if (v === null || isNaN(v)) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Tabela indexada com chave única (IDs podem se repetir na planilha)
const TABELA: (ProdutoTabela & { idx: string })[] = tabelaCustos.produtos.map((p, i) => ({
  ...p,
  idx: `t-${i}`,
}))

// Extrai o número do tamanho: "30g" -> 30, "500mL" -> 500, "1L" -> 1000
// T-F5-07 (09/12/2026) — tamanho também pode chegar como NÚMERO.
// O formulário grava texto ("200"), mas pedido de API/migração pode gravar 200 (número), e aí
// `.trim()` não existe e a tela inteira cai. Converte para texto antes de qualquer operação.
function extrairTamanho(tamanho: string | number): { numero: number | null; rotulo: string } {
  const texto = tamanho === null || tamanho === undefined ? '' : String(tamanho)
  if (!texto.trim()) return { numero: null, rotulo: '' }
  const s = texto.toLowerCase().replace(/\s/g, '')
  const mL = s.match(/(\d+(?:[.,]\d+)?)\s*(ml|l)\b/)
  if (mL) {
    const n = parseFloat(mL[1].replace(',', '.'))
    const litros = mL[2] === 'l' && !mL[0].includes('ml')
    return { numero: litros ? n * 1000 : n, rotulo: `${n}${litros ? 'L' : 'mL'}` }
  }
  const g = s.match(/(\d+(?:[.,]\d+)?)\s*(g|kg|gr)\b/)
  if (g) {
    const n = parseFloat(g[1].replace(',', '.'))
    const kg = g[2] === 'kg'
    return { numero: kg ? n * 1000 : n, rotulo: `${n}${kg ? 'kg' : 'g'}` }
  }
  // Número SEM unidade (ex.: "100") — o champion digitou "100" e o alerta de
  // Industrialização não saía (silêncio = violação do princípio do sistema).
  // Trata como o número puro (mL/g pelo valor): nunca silêncio.
  const puro = s.match(/^(\d+(?:[.,]\d+)?)$/)
  if (puro) {
    const v = parseFloat(puro[1].replace(',', '.'))
    return { numero: v, rotulo: `${v}` }
  }
  return { numero: null, rotulo: texto.trim() }
}

// T-F5-07: aceita número ou texto. Pedido vindo de API/migração grava número, e `.trim()`
// não existe em número — era mais uma porta para a tela cair.
function parseValor(valor: string | number): number {
  if (valor === null || valor === undefined || valor === '') return NaN
  let s = String(valor)
    .trim()
    .replace(/[R$\s]/g, '')
  s = s.replace(/\./g, '').replace(',', '.')
  const n = parseFloat(s)
  return isNaN(n) ? NaN : n
}

// Normaliza para comparação de nomes (remove acentos, caixa baixa)
function normalizar(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

// Rótulo legível do substantivo da categoria (para alertas ao vendedor)
const ROTULO_NOUN: Record<string, string> = {
  mascara: 'máscara',
  shampoo: 'shampoo',
  condicionador: 'condicionador',
  leave_in: 'leave-in',
  serum: 'sérum',
  creme: 'creme (sem enxágue)',
  oleo: 'óleo capilar',
  tonico: 'tônico',
  esfoliante: 'esfoliante',
  sabonete: 'sabonete líquido',
  demaquilante: 'demaquilante',
  agua_micelar: 'água micelar',
  cleansing_oil: 'cleansing oil',
  hidratante: 'hidratante',
  protetor_solar: 'protetor solar',
  bb_cream: 'BB cream',
  base: 'base (maquiagem)',
  corretivo: 'corretivo',
  blush: 'blush',
  labial: 'batom',
  delineador: 'delineador',
  rimmel: 'rímel',
  sobrancelha: 'produto de sobrancelha',
  sombra: 'sombra',
  iluminador: 'iluminador',
  primer: 'primer',
  fixador: 'fixador de maquiagem',
  lapis: 'lápis',
  perfume: 'perfume',
  colonia: 'colônia',
  body_splash: 'body splash',
  desodorante: 'desodorante',
  antitranspirante: 'antitranspirante',
  pos_barba: 'pós-barba',
  before_shave: 'before shave',
  cera: 'cera depilatória',
  creme_de_barbear: 'creme de barbear',
  gel_de_barbear: 'gel de barbear',
  espuma: 'espuma',
  gel: 'gel',
  creme_dental: 'creme/gel dental',
  enxaguatorio: 'enxaguatório bucal',
  fio_dental: 'fio dental',
  clareador_dental: 'clareador dental',
  oleo_essencial: 'óleo essencial',
  aromatizador: 'aromatizador de ambientes',
  home_spray: 'home spray',
  difusor: 'difusor de ambientes',
  talco: 'talco',
  bronzeador: 'autobronzeador',
}

// Rótulo legível do qualificador (para alertas ao vendedor)
const ROTULO_QUAL: Record<string, string> = {
  capilar: 'cabelo',
  facial: 'facial',
  corporal: 'corporal',
  bucal: 'bucal',
  intimo: 'íntimo',
  barba: 'barba',
  desodorante: 'desodorância',
  solar: 'proteção solar',
  perfumaria: 'perfumaria',
  ambiente: 'ambiente',
  infantil: 'infantil',
  masculino: 'masculino',
  feminino: 'feminino',
  unissex: 'unissex',
}

/* Categorias: substantivo (tipo de produto) × qualificador (uso) — governadas no
   arquivo de categorias (emenda champion 07/10: tolerância a typos via
   Damerau-Levenshtein proporcional + sinônimos + hífens/acentos). */
const CATEGORIAS: {
  noun: string
  padroes: RegExp[]
  usos: string[]
  rotulo: string
}[] = [
  {
    noun: 'shampoo',
    padroes: [/shampoo/, /xampu/],
    usos: ['capilar'],
    rotulo: 'shampoo',
  },
  {
    noun: 'condicionador',
    padroes: [/condicionador/],
    usos: ['capilar'],
    rotulo: 'condicionador',
  },
  {
    noun: 'mascara',
    padroes: [/mascara/],
    usos: ['capilar', 'facial'],
    rotulo: 'máscara',
  },
  {
    noun: 'leave_in',
    padroes: [/leave[- ]?in/],
    usos: ['capilar'],
    rotulo: 'leave-in',
  },
  {
    noun: 'serum',
    padroes: [/serum/],
    usos: ['capilar', 'facial'],
    rotulo: 'sérum',
  },
  {
    noun: 'creme',
    padroes: [/creme/],
    usos: ['capilar', 'facial', 'corporal'],
    rotulo: 'creme',
  },
  {
    noun: 'oleo',
    padroes: [/\boleo\b/],
    usos: ['capilar', 'corporal'],
    rotulo: 'óleo',
  },
  {
    noun: 'tonico',
    padroes: [/tonico/],
    usos: ['facial', 'capilar'],
    rotulo: 'tônico',
  },
  {
    noun: 'esfoliante',
    padroes: [/esfoliante/],
    usos: ['facial', 'corporal'],
    rotulo: 'esfoliante',
  },
  {
    noun: 'sabonete',
    padroes: [/sabonete/],
    usos: ['facial', 'corporal', 'intimo'],
    rotulo: 'sabonete líquido',
  },
  {
    noun: 'demaquilante',
    padroes: [/demaquilante/],
    usos: ['facial'],
    rotulo: 'demaquilante',
  },
  {
    noun: 'agua_micelar',
    padroes: [/agua micelar/, /aguamicelar/],
    usos: ['facial'],
    rotulo: 'água micelar',
  },
  {
    noun: 'cleansing_oil',
    padroes: [/cleansing oil/, /cleansingoil/],
    usos: ['facial'],
    rotulo: 'cleansing oil',
  },
  {
    noun: 'hidratante',
    padroes: [/hidratante/],
    usos: ['facial', 'corporal'],
    rotulo: 'hidratante',
  },
  {
    noun: 'protetor_solar',
    padroes: [/protetor solar/, /protetorsolar/, /fps/],
    usos: ['solar'],
    rotulo: 'protetor solar',
  },
  {
    noun: 'bb_cream',
    padroes: [/bb cream/, /bbcream/],
    usos: ['facial'],
    rotulo: 'BB cream',
  },
  {
    noun: 'base',
    padroes: [/\bbase\b/],
    usos: ['facial'],
    rotulo: 'base (maquiagem)',
  },
  {
    noun: 'corretivo',
    padroes: [/corretivo/],
    usos: ['facial'],
    rotulo: 'corretivo',
  },
  {
    noun: 'blush',
    padroes: [/blush/],
    usos: ['facial'],
    rotulo: 'blush',
  },
  {
    noun: 'labial',
    padroes: [/batom/, /labial/],
    usos: ['facial'],
    rotulo: 'batom',
  },
  {
    noun: 'delineador',
    padroes: [/delineador/],
    usos: ['facial'],
    rotulo: 'delineador',
  },
  {
    noun: 'rimmel',
    padroes: [/rimmel/],
    usos: ['facial'],
    rotulo: 'rímel',
  },
  {
    noun: 'sobrancelha',
    padroes: [/sobrancelha/],
    usos: ['facial'],
    rotulo: 'produto de sobrancelha',
  },
  {
    noun: 'sombra',
    padroes: [/sombra/],
    usos: ['facial'],
    rotulo: 'sombra',
  },
  {
    noun: 'iluminador',
    padroes: [/iluminador/],
    usos: ['facial'],
    rotulo: 'iluminador',
  },
  {
    noun: 'primer',
    padroes: [/primer/],
    usos: ['facial'],
    rotulo: 'primer',
  },
  {
    noun: 'fixador',
    padroes: [/fixador/],
    usos: ['facial'],
    rotulo: 'fixador de maquiagem',
  },
  {
    noun: 'lapis',
    padroes: [/lapis/],
    usos: ['facial'],
    rotulo: 'lápis',
  },
  {
    noun: 'perfume',
    padroes: [/perfume/],
    usos: ['perfumaria'],
    rotulo: 'perfume',
  },
  {
    noun: 'colonia',
    padroes: [/colonia/],
    usos: ['perfumaria'],
    rotulo: 'colônia',
  },
  {
    noun: 'body_splash',
    padroes: [/body splash/, /bodysplash/],
    usos: ['perfumaria'],
    rotulo: 'body splash',
  },
  {
    noun: 'desodorante',
    padroes: [/desodorante/],
    usos: ['desodorante'],
    rotulo: 'desodorante',
  },
  {
    noun: 'antitranspirante',
    padroes: [/antitranspirante/],
    usos: ['desodorante'],
    rotulo: 'antitranspirante',
  },
  {
    noun: 'pos_barba',
    padroes: [/pos[- ]?barba/, /posbarba/],
    usos: ['barba'],
    rotulo: 'pós-barba',
  },
  {
    noun: 'before_shave',
    padroes: [/before[- ]?shave/],
    usos: ['barba'],
    rotulo: 'before shave',
  },
  {
    noun: 'cera',
    padroes: [/\bcera\b/],
    usos: ['corporal'],
    rotulo: 'cera depilatória',
  },
  {
    noun: 'creme_de_barbear',
    padroes: [/creme de barbear/],
    usos: ['barba'],
    rotulo: 'creme de barbear',
  },
  {
    noun: 'gel_de_barbear',
    padroes: [/gel de barbear/],
    usos: ['barba'],
    rotulo: 'gel de barbear',
  },
  {
    noun: 'espuma',
    padroes: [/espuma/],
    usos: ['barba', 'facial', 'corporal'],
    rotulo: 'espuma',
  },
  {
    noun: 'gel',
    padroes: [/\bgel\b/],
    usos: ['capilar', 'corporal', 'facial'],
    rotulo: 'gel',
  },
  {
    noun: 'creme_dental',
    padroes: [/creme dental/, /gel dental/, /pasta de dente/, /pasta dental/],
    usos: ['bucal'],
    rotulo: 'creme/gel dental',
  },
  {
    noun: 'enxaguatorio',
    padroes: [/enxaguatorio/, /enxaguatoriou bucal/, /enxaguatório bucal/],
    usos: ['bucal'],
    rotulo: 'enxaguatório bucal',
  },
  {
    noun: 'fio_dental',
    padroes: [/fio dental/],
    usos: ['bucal'],
    rotulo: 'fio dental',
  },
  {
    noun: 'clareador_dental',
    padroes: [/clareador dental/, /clareamento dental/],
    usos: ['bucal'],
    rotulo: 'clareador dental',
  },
  {
    noun: 'oleo_essencial',
    padroes: [/oleo essencial/],
    usos: ['perfumaria', 'ambiente'],
    rotulo: 'óleo essencial',
  },
  {
    noun: 'aromatizador',
    padroes: [/aromatizador/],
    usos: ['ambiente'],
    rotulo: 'aromatizador de ambientes',
  },
  {
    noun: 'home_spray',
    padroes: [/home spray/, /homespray/],
    usos: ['ambiente'],
    rotulo: 'home spray',
  },
  {
    noun: 'difusor',
    padroes: [/difusor/],
    usos: ['ambiente'],
    rotulo: 'difusor de ambientes',
  },
  {
    noun: 'talco',
    padroes: [/talco/],
    usos: ['corporal'],
    rotulo: 'talco',
  },
  {
    noun: 'bronzeador',
    padroes: [/autobronzeador/, /auto bronzeador/],
    usos: ['solar'],
    rotulo: 'autobronzeador',
  },
]

// Distância de Damerau-Levenshtein (com transposição adjacente)
function damerau(a: string, b: string): number {
  const m = a.length
  const n = b.length
  const d: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 0; i <= m; i++) d[i][0] = i
  for (let j = 0; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + custo)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[m][n]
}

// Tolerância proporcional (champion): 1 erro em palavras curtas, 2 em palavras 8+
function tolerancia(palavra: string): number {
  if (palavra.length <= 4) return 0
  if (palavra.length <= 7) return 1
  return 2
}

// Identifica a categoria do que o vendedor digitou (substantivo + qualificador).
// Retorna null quando nada casa — o alerta pede revisão (nunca sugere errado).
function identificarCategoria(descricao: string): {
  noun: string
  rotulo: string
  usos: string[]
} | null {
  const s = normalizar(descricao)
  // qualificadores presentes na descrição
  const quals: string[] = []
  for (const [q, rgx] of Object.entries({
    capilar: /capilar|cabelo/,
    facial: /facial|face/,
    corporal: /corporal|corpo/,
    bucal: /bucal|oral|dente/,
    intimo: /intimo/,
    barba: /barba/,
    desodorante: /desodor/,
    solar: /solar|sol\b/,
    perfumaria: /perfumar/,
    ambiente: /ambiente|ar\b/,
    infantil: /infantil|bebe/,
    masculino: /masculino/,
    feminino: /feminino/,
    unissex: /unissex/,
  })) {
    if (rgx.test(s)) quals.push(q)
  }
  // substantivo com tolerância a typo (Damerau por palavra)
  const palavras = s.split(' ').filter((w) => w.length > 2)
  let melhor: { noun: string; rotulo: string; usos: string[]; dist: number } | null = null
  for (const cat of CATEGORIAS) {
    for (const rgx of cat.padroes) {
      if (rgx.test(s)) {
        const dist = 0
        if (!melhor || dist < melhor.dist)
          melhor = { noun: cat.noun, rotulo: cat.rotulo, usos: cat.usos, dist }
      }
    }
  }
  if (melhor) return { noun: melhor.noun, rotulo: melhor.rotulo, usos: melhor.usos }
  // tolerância a typo palavra a palavra (só substantivos, palavras 5+)
  for (const w of palavras) {
    if (w.length < 5) continue
    for (const cat of CATEGORIAS) {
      const nucleo = cat.noun.split('_')[0]
      if (nucleo.length < 5) continue
      if (damerau(w, nucleo) <= tolerancia(nucleo)) {
        return { noun: cat.noun, rotulo: cat.rotulo, usos: cat.usos }
      }
    }
  }
  return null
}

// Categoria AMBÍGUA: mesma palavra casa 2+ substantivos (ex.: "gel" → gel capilar,
// gel de barbear, gel dental) — o alerta pede para escolher a linha (champion 07/10).
function categoriaAmbigua(descricao: string): boolean {
  const s = normalizar(descricao)
  const palavras = s.split(' ').filter((w) => w.length > 2)
  let hits = 0
  for (const cat of CATEGORIAS) {
    for (const rgx of cat.padroes) {
      if (rgx.test(s)) {
        hits++
        break
      }
    }
  }
  if (hits > 1) return true
  for (const w of palavras) {
    if (w.length < 5) continue
    let casas = 0
    for (const cat of CATEGORIAS) {
      const nucleo = cat.noun.split('_')[0]
      if (nucleo.length < 5) continue
      if (damerau(w, nucleo) <= tolerancia(nucleo)) casas++
    }
    if (casas > 1) return true
  }
  return false
}

/* Sinônimos aceitos na descrição (champion): mapeiam palavras do pedido para o
   substantivo canônico — bronzeador→autobronzeador, xampu→shampoo, etc. */
const SINONIMOS: Record<string, string> = {
  bronzeador: 'autobronzeador',
  xampu: 'shampoo',
  soro: 'serum',
  micelar: 'agua_micelar',
}

/* Tipo de produto de PERFUMARIA pela descrição pedida (emenda 07/10):
   perfume × body splash × aromatizador — cada um tem tabela e mão-de-obra próprias.
   Emenda champion (13/10): "perfume" a seco = PERFUME CORPORAL (erro primário
   corrigido — sempre foi assim); "perfume para cabelo" é produto CAPILAR da tabela
   de cosméticos (12582/125821), NÃO perfumaria. Na dúvida, o sistema PERGUNTA. */
function tipoPerfumaria(descricao: string): string | null {
  const s = normalizar(descricao)
  if (/body splash|bodysplash/.test(s)) return 'body_splash'
  if (/aromatizador/.test(s)) return 'aromatizador'
  if (/\bperfume\b|\bperfumes\b/.test(s)) {
    if (/cabelo|capilar/.test(s)) return null // perfume para cabelo = capilar (tabela de cosméticos)
    return 'perfume' // perfume a seco = perfume corporal
  }
  return null
}

function faixaDeVolume(vol: number): string {
  if (vol <= 20) return 'ate_20ml'
  if (vol <= 50) return '21_50ml'
  if (vol <= 100) return '51_100ml'
  if (vol <= 250) return '101_250ml'
  if (vol <= 500) return '251_500ml'
  return 'mais_500ml'
}

// Custo unitário na tabela de Perfumaria (com fragrância); null se a faixa não é ofertada.
function custoPerfumaria(p: ProdutoPerfumaria, vol: number): number | null {
  const mo = p.mao_obra_faixas?.[faixaDeVolume(vol)]
  if (mo === undefined || mo === null) return null
  return (p.valor_kg / 1000) * vol + mo
}

// Emenda champion (12/10): custo da FLORUS na Industrialização — base×(1−%) + MO + celofane
// (fórmula da planilha "Calculando o Custo de um Perfume", validada centavo a centavo:
// 100mL Standard 10% → 1,89 + 8,50 + 1,00 = R$ 11,39 = célula D19).
function custoFlorusInd(tipo: string, vol: number, conc: number, baseKg: number): number | null {
  const mo = INDUSTRIALIZACAO?.mao_de_obra?.[tipo]?.[faixaDeVolume(vol)]
  if (mo === undefined || mo === null) return null
  return (baseKg / 1000) * vol * (1 - conc) + mo + 1.0
}

// Custo da fragrância por unidade: US$/kg × câmbio ÷ 1000 × mL × %
function custoFragancia(vol: number, conc: number, usdKg: number, cambio: number): number {
  return (usdKg * cambio * vol * conc) / 1000
}

// Máximo US$/kg de fragrância que cabe no objetivo (Popular, base mais barata —
// champion: objetivo apertado libera verba para a fragrância, termo dominante).
function usdMaxParaObjetivo(
  tipo: string,
  vol: number,
  conc: number,
  objetivo: number,
  cambio: number,
): number | null {
  const mo = INDUSTRIALIZACAO?.mao_de_obra?.[tipo]?.[faixaDeVolume(vol)]
  if (mo === undefined || mo === null) return null
  const fixo = (BASES_IND.Popular / 1000) * vol * (1 - conc) + mo + 1.0
  const sobra = objetivo - fixo
  if (sobra <= 0) return 0
  return sobra / ((cambio / 1000) * vol * conc)
}

const BASES_IND: Record<string, number> = INDUSTRIALIZACAO?.bases ?? {
  Premium: 27,
  Standard: 21,
  Popular: 12,
}

// Monta as 3 opções de sugestão (champion 12/10): Qualidade alta (Premium + centro da
// faixa US$80–110), Equilibrada (Standard + US$80) e Ajustada ao objetivo (Popular +
// o máximo US$/kg que cabe no objetivo, arredondado a US$5). % presumido por tipo
// quando o cliente não informou — e o alerta MOSTRA que presumiu.
function sugerirIndustrializacao(
  tipo: string,
  vol: number,
  objetivo: number,
  conc: number,
  cambio: number,
): OpcaoIndustrializacao[] | null {
  const montar = (rotulo: string, baseNome: string, usd: number): OpcaoIndustrializacao | null => {
    const baseKg = BASES_IND[baseNome]
    const custoFlorus = custoFlorusInd(tipo, vol, conc, baseKg)
    if (custoFlorus === null) return null
    const custoFrag = custoFragancia(vol, conc, usd, cambio)
    return {
      rotulo,
      base: baseNome,
      // ID real da tabela jan-2025 (champion 14/10): a linha exibe o ID do item de
      // Mão-de-Obra do tipo (ex.: perfume = 13650) — nunca rótulo interno "IND-".
      idTabela: INDUSTRIALIZACAO?.ids_fonte?.mao_de_obra?.[tipo] ?? '',
      idBaseTabela: INDUSTRIALIZACAO?.ids_fonte?.bases?.[baseNome] ?? '',
      baseKg,
      usdFrag: usd,
      conc,
      concPresumida: false,
      custoFlorus,
      custoFrag,
      custoTotal: custoFlorus + custoFrag,
    }
  }
  const alta = montar('Qualidade alta', 'Premium', QUALIDADE_ALTA.usd_ref)
  const equil = montar('Equilibrada', 'Standard', QUALIDADE_ALTA.usd_min)
  const usdMax = usdMaxParaObjetivo(tipo, vol, conc, objetivo, cambio)
  const usdPop =
    usdMax === null ? null : Math.min(QUALIDADE_ALTA.usd_max, Math.round(usdMax / 5) * 5)
  const ajustada = usdPop && usdPop > 0 ? montar('Ajustada ao objetivo', 'Popular', usdPop) : null
  // F2 (champion 13/10): opção "Cliente fornece a fragrância" — custo Florus sem fragrância
  // (cliente envia); usdFrag=0 só para a coluna não mostrar valor inventado.
  const fragCliente: OpcaoIndustrializacao | null = (() => {
    const baseKg = BASES_IND.Premium
    const custoFlorus = custoFlorusInd(tipo, vol, conc, baseKg)
    if (custoFlorus === null) return null
    return {
      rotulo: 'Cliente fornece a fragrância',
      base: 'Premium',
      idTabela: INDUSTRIALIZACAO?.ids_fonte?.mao_de_obra?.[tipo] ?? '',
      idBaseTabela: INDUSTRIALIZACAO?.ids_fonte?.bases?.Premium ?? '',
      baseKg,
      usdFrag: 0,
      conc,
      concPresumida: false,
      custoFlorus,
      custoFrag: 0,
      custoTotal: custoFlorus,
      fragCliente: true,
    }
  })()
  const ops = [alta, equil, ajustada, fragCliente].filter(
    (o): o is OpcaoIndustrializacao => o !== null,
  )
  return ops.length ? ops : null
}

// Custo unitário na Industrialização; null se a faixa não é ofertada (nunca inventar).
function custoIndustrializacao(
  tipo: string,
  vol: number,
  concentracao: number,
  baseKg: number,
): number | null {
  const mo = INDUSTRIALIZACAO?.mao_de_obra?.[tipo]?.[faixaDeVolume(vol)]
  if (mo === undefined || mo === null) return null
  const base = (baseKg / 1000) * vol * (1 - concentracao)
  return base + mo + 1.0
}

interface CotacaoProps {
  produtos: ItemProduto[]
  // E2 (champion 18/10, v0.0.133): a seleção da Cotação É o vínculo com o catálogo —
  // gravada no item da Avaliação (produto_id) e persistida com o pedido. Fim do
  // vínculo manual na Composição.
  onSelecionarProduto?: (itemProdutoId: string, produtoId: string) => void
  // T-F2-005 (emenda do champion 20/10): serviços por linha E valores por linha
  // (Mão-de-Obra da fórmula travada + Anvisa POR PRODUTO) gravados no item da
  // Avaliação — o motor de investimento lê server-side. Lógica de custo intocada.
  onServicosPorLinha?: (itemProdutoId: string, servicos: string[]) => void
  onValoresPorLinha?: (itemProdutoId: string, maoDeObra: string, anvisa: string) => void
}

export default function Cotacao({
  produtos,
  onSelecionarProduto,
  onServicosPorLinha,
  onValoresPorLinha,
}: CotacaoProps & {
  onServicosPorLinha?: (itemProdutoId: string, servicos: string[]) => void
  onValoresPorLinha?: (itemProdutoId: string, maoDeObra: string, anvisa: string) => void
}) {
  // Emenda champion (29/09): confirmação por linha = { idx do produto escolhido,
  // descrição pedida no momento da confirmação }. Guardar a descrição permite o
  // alerta VOLTAR se o vendedor mudar a descrição depois de confirmar (nova
  // orientação precisa de nova confirmação).
  // F1 (champion 13/10): opção de INDUSTRIALIZAÇÃO escolhida pelo vendedor por linha —
  // preenche a linha da Cotação (produto, custo total/un, anvisa) para aprovar/revisar.
  const [indEscolhidas, setIndEscolhidas] = useState<Record<string, OpcaoIndustrializacao>>({})
  const [selecoes, setSelecoes] = useState<Record<string, { idx: string; desc: string }>>({})

  // E3 (champion 18/10, v0.0.133): a seleção da Cotação PERSISTE com o pedido —
  // ao reabrir (rascunho salvo), restaura do produto_id gravado no item da Avaliação.
  useEffect(() => {
    const restauradas: Record<string, { idx: string; desc: string }> = {}
    for (const item of produtos) {
      if (!item.produto_id) continue
      const t = TABELA.find((p) => p.id === item.produto_id)
      if (t && !selecoes[item.id]) restauradas[item.id] = { idx: t.idx, desc: item.produto }
    }
    if (Object.keys(restauradas).length > 0) setSelecoes((m) => ({ ...restauradas, ...m }))
    // roda na montagem e quando os itens mudam de identidade (pedido carregado)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [produtos.map((p) => p.id).join('|')])

  // Emenda champion (12/10): câmbio CONFIRMADO pelo vendedor (indicado com fonte/data,
  // digitável) + serviços de acabamento marcados por linha (custo final p/ aprovar/revisar).
  const [cambioConfirmado, setCambioConfirmado] = useState<number | null>(null)
  const [cambioDigitado, setCambioDigitado] = useState('')
  const [servicosPorLinha, setServicosPorLinha] = useState<Record<string, string[]>>({})
  const cambio = cambioConfirmado ?? CAMBIO_VALOR

  function confirmarCambio() {
    const n = parseFloat(cambioDigitado.replace(',', '.'))
    if (!isNaN(n) && n > 0) {
      setCambioConfirmado(n)
    } else {
      setCambioConfirmado(CAMBIO_VALOR)
    }
  }

  const linhas = useMemo(() => {
    // T-F5-07: mapa de ANVISA já cobrada nesta renderização — uma vez por PRODUTO
    const anvisaPorProduto: Record<string, boolean> = {}
    return (
      produtos
        // T-F5-07: nome do produto também convertido — mesmo motivo do tamanho e da quantidade
        .filter((item) => String(item.produto || '').trim())
        .map((item) => {
          const { numero, rotulo } = extrairTamanho(item.tamanho || '')
          const objetivo = parseValor(item.objetivo_custo || '')
          // T-F5-07 (09/12/2026) — A TELA QUEBRAVA COM QUANTIDADE NUMÉRICA.
          //
          // O DEFEITO, medido no navegador: `item.quantidade.replace is not a function` e a
          // página inteira caía em branco ("Criado com o Skip") ao abrir o formulário de um
          // pedido cuja quantidade estava gravada como NÚMERO. O pedido do formulário grava
          // texto ("1000"), mas pedido vindo de API, de migração ou de cálculo grava número —
          // e aí `String.prototype.replace` não existe.
          //
          // Agora o valor é convertido para texto antes de limpar os dígitos: os dois formatos
          // funcionam, e a tela não morre por causa do tipo do dado.
          const quantidade = item.quantidade
            ? parseInt(String(item.quantidade).replace(/\D/g, ''), 10) || null
            : null

          // Sugestões: SOMENTE produtos da mesma categoria do que foi pedido
          // (regra do champion: shampoo → shampoo; máscara capilar → máscara capilar;
          // perfume nunca se mistura com body splash/colônia/aromatizador).
          const palavras = normalizar(item.produto)
            .split(' ')
            .filter((w) => w.length > 2)
          const sugestoes: Sugestao[] = TABELA.map((p) => {
            const desc = normalizar(p.descricao)
            // score só ordena DENTRO da categoria (afinidade de palavras + proximidade
            // do objetivo de custo). A filtraagem dura é feita depois pelo filtro.
            let score = 0
            for (const w of palavras) {
              if (desc.includes(w)) score += 3
            }
            // Debug 14/10 (champion: sugestão R$ 6,83 → selecionado R$ 10,83): o item do
            // seletor mostrava o custo SEM a mão-de-obra; a linha calcula COM (fórmula
            // oficial: (valor_kg÷1000)×tamanho + mão-de-obra). A sugestão usa a MESMA
            // fórmula — o valor visto na sugestão é exatamente o que vira a linha.
            const moSug =
              numero !== null ? (numero <= 300 ? p.mao_obra_ate_300ml : p.mao_obra_mais_300ml) : 0
            const custo = (p.valor_kg / 1000) * (numero ?? 0) + (moSug ?? 0)
            const diffObjetivo = objetivo > 0 && !isNaN(objetivo) ? Math.abs(custo - objetivo) : 0
            return {
              idx: p.idx,
              produto: p,
              score: score * 1000 - diffObjetivo,
              custoUnitario: custo,
            }
          })

          // Alertas ao vendedor (regra do champion):
          // 1) categoria não identificada → alerta e sem sugestões;
          // 2) pedido sem uso definido (ex.: só "soro" ou "máscara") → alerta pedindo uso;
          // 3) categoria AMBÍGUA (ex.: "gel") → alerta pedindo para escolher a linha.
          const catPedido = identificarCategoria(item.produto)
          const ambigua = categoriaAmbigua(item.produto)
          let alerta: string | null = null
          if (!catPedido) {
            alerta = `⚠️ Não reconhecemos a categoria de "${item.produto}" — revise a descrição (ex.: "shampoo para cabelo", "sérum facial") para ver sugestões da tabela.`
          } else if (
            ambigua &&
            !item.produto
              .toLowerCase()
              .match(/cabel|facial|corporal|bucal|barba|intimo|solar|ambiente/)
          ) {
            alerta = `⚠️ "${item.produto}" pode ser mais de uma linha de produto (ex.: gel capilar, gel de barbear, gel dental). Especifique o uso na descrição para sugerirmos produtos certos.`
          }

          let alertaIndustrializacao: string | null = null
          let industrializacao: SugestaoIndustrializacao[] | null = null
          let opcoesIndustria: OpcaoIndustrializacao[] | null = null
          if (tipoPerfumaria(item.produto) && !isNaN(objetivo) && objetivo > 0 && numero !== null) {
            // custo de referência: menor da tabela de Perfumaria para o MESMO tipo de
            // produto (perfume × body splash × aromatizador) na mesma faixa — comparar
            // perfume com body splash rebaixaria a referência e esconderia o alerta.
            const tipoPerf = tipoPerfumaria(item.produto) as string
            const padraoTipo: Record<string, RegExp> = {
              perfume: /perfume corporal/i,
              body_splash: /body splash/i,
              aromatizador: /aromatizador/i,
            }
            const custosTabela = PERFUMARIA.filter((p) => padraoTipo[tipoPerf].test(p.descricao))
              .map((p) => custoPerfumaria(p, numero))
              .filter((c): c is number => c !== null)
            const custoRef = custosTabela.length ? Math.min(...custosTabela) : null
            if (custoRef !== null && objetivo < custoRef * (1 - LIMIAR_ABAIXO)) {
              const rotuloTipo =
                tipoPerf === 'perfume'
                  ? 'perfume'
                  : tipoPerf === 'body_splash'
                    ? 'body splash'
                    : 'aromatizador de ambientes'
              // Concentração: se o cliente informou (% na descrição), usa; senão PRESUME o
              // padrão do tipo e mostra que presumiu (champion 12/10: o cliente raramente
              // declara o % — exigir é erro conceitual; a qualidade mora no CUSTO da fragrância).
              const concMatch = item.produto.toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*%/)
              const concentracao = concMatch
                ? parseFloat(concMatch[1].replace(',', '.')) / 100
                : (CONC_PADRAO[tipoPerf] ?? 0.2)
              const concPresumida = !concMatch

              const moFaixa = INDUSTRIALIZACAO?.mao_de_obra?.[tipoPerf]?.[faixaDeVolume(numero)]
              if (moFaixa === undefined || moFaixa === null) {
                alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). O formato de INDUSTRIALIZAÇÃO pode resolver, mas não há faixa de mão-de-obra ofertada para esse tamanho — confirme o tamanho do frasco ou consulte a equipe técnica.`
              } else {
                opcoesIndustria = sugerirIndustrializacao(
                  tipoPerf,
                  numero,
                  objetivo,
                  concentracao,
                  cambio,
                )
                if (opcoesIndustria && opcoesIndustria.length > 0) {
                  const concTxt = concPresumida
                    ? `concentração padrão de ${Math.round(concentracao * 100)}% (o cliente raramente informa o % — se ele informar, escreva na descrição)`
                    : `concentração de ${Math.round(concentracao * 100)}% (informada pelo cliente)`
                  alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). Nesse caso o formato de INDUSTRIALIZAÇÃO costuma resolver — a Florus fornece base, mão-de-obra e acabamento; a fragrância pode ser fornecida pelo cliente (última opção) ou contratada por nós. A qualidade percebida vem do CUSTO da fragrância, não da concentração: cliente quer QUALIDADE ALTA → fragrância US$ ${QUALIDADE_ALTA.usd_min}–${QUALIDADE_ALTA.usd_max}/kg com ${Math.round(QUALIDADE_ALTA.conc_min * 100)}–${Math.round(QUALIDADE_ALTA.conc_max * 100)}% (base Premium); objetivo apertado → base mais barata libera verba para a fragrância. Escolha uma opção abaixo para preencher a cotação. Sugestões para ${numero} mL, ${concTxt}:`
                } else {
                  alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). O formato de INDUSTRIALIZAÇÃO pode resolver, mas o objetivo não cobre nem a opção mais barata — revise o objetivo com o cliente ou consulte a equipe técnica.`
                }
              }
            }
          }

          // Ordenação (correção do champion, 2026-09-21): PRIMEIRO a afinidade com o
          // que o vendedor descreveu (ex.: "niacinamida" sobe os séruns com niacinamida),
          // DEPOIS a proximidade do objetivo de custo DENTRO do mesmo nível de afinidade.
          // Produtos multiuso não são penalizados: o mesmoUso conta se o pedido e o
          // candidato compartilham QUALQUER uso declarado.
          const usosPedido = catPedido?.usos ?? []
          const afinidade = (s: Sugestao): number => {
            const desc = normalizar(s.produto.descricao)
            if (!catPedido) return 0
            const catProd = identificarCategoria(s.produto.descricao)
            if (catProd && catProd.noun === catPedido.noun) {
              // Emenda champion (13/10, foto): "Perfume a 20%" (corporal) NÃO pode
              // sugerir "Perfume para Cabelo". Regra pela DESCRIÇÃO do candidato
              // (a categoria dele herda 'perfumaria' e não distingue): se o candidato
              // é específico de um uso (cabelo/capilar) e o pedido NÃO menciona esse
              // uso, o candidato é EXCLUÍDO — perfume a seco = corporal (champion).
              const descCandidato = desc
              const candCapilar = /cabelo|capilar/.test(descCandidato)
              const pedidoCapilar = /cabelo|capilar/.test(normalizar(item.produto))
              if (candCapilar && !pedidoCapilar) return 0
              return 2
            }
            return 0
          }
          let sugestoesOrdenadas = sugestoes
            .map((s) => ({ ...s, af: afinidade(s) }))
            .filter((s) => s.af > 0)
            .sort((a, b) => b.af - a.af || (b.score ?? 0) - (a.score ?? 0))
            .slice(0, 8)

          // F3 (champion 13/10): pedido de PERFUMARIA (perfume corporal/body splash/
          // aromatizador) sugere da tabela de PERFUMARIA — os produtos desse tipo na
          // tabela geral são só os capilares (12582/125821), que a exclusão do uso
          // incompatível remove. Custo pela fórmula da perfumaria (valor_kg/1000×vol + MO).
          const tipoPerfPedido = tipoPerfumaria(item.produto)
          if (
            tipoPerfPedido &&
            sugestoesOrdenadas.length === 0 &&
            numero !== null &&
            PERFUMARIA.length > 0
          ) {
            const padraoTipo: Record<string, RegExp> = {
              perfume: /perfume corporal/i,
              body_splash: /body splash/i,
              aromatizador: /aromatizador/i,
            }
            const rgx = padraoTipo[tipoPerfPedido as string]
            sugestoesOrdenadas = PERFUMARIA.filter((p) => !rgx || rgx.test(p.descricao))
              .map((p) => {
                const custo = custoPerfumaria(p, numero!)
                return {
                  idx: `pf-${p.id}`,
                  produto: {
                    id: p.id,
                    descricao: p.descricao,
                    valor_kg: p.valor_kg,
                    minimo_kg: p.minimo_kg,
                    anvisa: p.anvisa,
                    mao_obra_ate_300ml:
                      p.mao_obra_faixas?.['ate_20ml'] ?? p.mao_obra_faixas?.['21_50ml'] ?? 0,
                    mao_obra_mais_300ml: p.mao_obra_faixas?.['251_500ml'] ?? 0,
                  } as ProdutoTabela & { idx: string },
                  score: custo === null ? 0 : -custo,
                  custoUnitario: custo ?? 0,
                  af: 2,
                }
              })
              .filter((s) => s.custoUnitario > 0)
              .sort((a, b) => a.custoUnitario - b.custoUnitario)
          }

          // Emenda champion (29/09): o alerta orienta a ESCOLHA — some quando o vendedor
          // ABRIR o seletor e CONFIRMAR o produto (mesmo que seja o já sugerido) e volta
          // se a descrição pedida mudar depois da confirmação. O seletor vem pré-preenchido
          // com a sugestão, por isso a confirmação é capturada em onOpenChange (abrir +
          // fechar sem trocar = confirmou) e não só em onValueChange.
          const conf = selecoes[item.id]
          // Debug 19/10 (champion: perfume sem alerta de mínimo): quando a sugestão vem da
          // tabela de PERFUMARIA (F3, idx "pf-..."), a busca só na tabela geral (sugestoes)
          // não achava a seleção → selecionado null → sem alerta E1 e ID "—" na linha.
          // A seleção é achada na MESMA lista que o seletor renderiza (sugestoesOrdenadas).
          const selecionado =
            sugestoes.find((s) => s.idx === conf?.idx) ??
            sugestoesOrdenadas.find((s) => s.idx === conf?.idx) ??
            null
          const selecaoValida = !!conf && conf.desc === item.produto
          const alertaVisivel = alerta && !selecaoValida ? alerta : null

          // E1 (champion 18/10, v0.0.132): ALERTA DE LOTE MÍNIMO na Cotação — a regra de
          // precedência do champion (15/10) passa a valer AQUI, na hora da seleção:
          // pedido convertido (qtd × tamanho ÷ 1000; g e mL iguais — emenda 15/10) abaixo
          // do mínimo do produto selecionado → alerta com o mínimo e o equivalente em un.
          // Nunca bloqueia a linha; a exceção auditada continua na Composição (RN-2.008).
          const kgPedidoE1 =
            numero !== null && quantidade !== null ? (numero * quantidade) / 1000 : null
          // GAP B (debug 19/10): a escolha de INDUSTRIALIZAÇÃO (quadro azul, "Usar esta
          // opção") não é produto da tabela geral — o mínimo dela é o da PERFUMARIA:
          // 100 kg (todos os itens de perfumaria da tabela jan-2025 têm mínimo 100 kg).
          const prodSelE1 = selecionado?.produto ?? null
          const minimoE1 = prodSelE1?.minimo_kg ?? null
          // ATENÇÃO (debug 19/10 noite): o mínimo final e o alerta E1 são calculados
          // APÓS a declaração de indOp (bloco F1 abaixo) — referenciar indOp aqui,
          // antes da declaração, era erro TDZ e derrubava a página (tela branca).

          // F1 (champion 13/10): opção de industrialização escolhida governa a linha —
          // custo unitário = TOTAL da opção (base + fragrância + MO) + serviços marcados;
          // anvisa = tabela de industrialização (450/un); ID "IND-" para diferenciar.
          const indOp = indEscolhidas[item.id]

          // E1 (champion 18/10, v0.0.132): ALERTA DE LOTE MÍNIMO na Cotação — calculado
          // AQUI (após indOp) para cobrir os 3 caminhos de seleção: tabela geral,
          // PERFUMARIA (F3, idx "pf-") e opção de Industrialização (mínimo 100 kg da
          // perfumaria na tabela jan-2025). Referenciar indOp antes daqui era erro TDZ
          // e derrubava a página (tela branca — debug 19/10 noite).
          const minimoFinalE1 = indOp ? 100 : minimoE1
          const temSelE1 = !!indOp || !!prodSelE1
          const unPorKgE1 =
            minimoFinalE1 !== null && kgPedidoE1 !== null && kgPedidoE1 > 0 && quantidade
              ? Math.ceil(minimoFinalE1 / (kgPedidoE1 / quantidade))
              : null
          const alertaMinimoE1 =
            temSelE1 && kgPedidoE1 !== null && minimoFinalE1 !== null && kgPedidoE1 < minimoFinalE1
              ? `Pedido abaixo do lote mínimo: ${Math.round(kgPedidoE1 * 1000) / 1000} kg pedidos × mínimo ${minimoFinalE1} kg — sugerido ${minimoFinalE1} kg ≈ ${unPorKgE1 ?? '—'} un. Confirme com o cliente antes de seguir.`
              : null

          const servicosMarcados = servicosPorLinha[item.id] ?? []
          const servicosUn = servicosMarcados.reduce(
            (acc, id) =>
              acc + ((tabelaCustos.servicos ?? []).find((s) => s.id === id)?.mao_obra ?? 0),
            0,
          )
          const custoUnitInd = indOp && numero !== null ? indOp.custoTotal + servicosUn : null
          const totalProducaoInd =
            custoUnitInd !== null && quantidade !== null ? custoUnitInd * quantidade : null
          const subtotalInd =
            totalProducaoInd !== null ? totalProducaoInd + (INDUSTRIALIZACAO?.anvisa ?? 0) : null

          const maoObra =
            selecionado && numero !== null
              ? numero <= 300
                ? selecionado.produto.mao_obra_ate_300ml
                : selecionado.produto.mao_obra_mais_300ml
              : null
          const custoUnitario =
            selecionado && numero !== null
              ? (selecionado.produto.valor_kg / 1000) * numero + (maoObra ?? 0)
              : null
          const totalProducao =
            custoUnitario !== null && quantidade !== null ? custoUnitario * quantidade : null
          // T-F5-07 (09/12/2026) — A ANVISA É UMA VEZ POR PRODUTO TAMBÉM AQUI.
          //
          // O DEFEITO, medido na tela: duas linhas do MESMO produto mostravam R$ 450 de
          // ANVISA CADA UMA e o Total Geral saía R$ 900 mais alto do que devia. A regra do
          // champion (20/10/2026) é "ANVISA = UMA VEZ POR PRODUTO, nunca por quantidade" —
          // o servidor foi corrigido nesta mesma task, e a tela tinha o mesmo erro.
          //
          // A primeira linha de cada produto paga a ANVISA; as seguintes mostram R$ 0,00 e
          // o subtotal delas é só a produção. Produto diferente é produto diferente: paga.
          const chaveAnvisa = selecionado ? selecionado.produto.id : ''
          const anvisaJaUsada = anvisaPorProduto[chaveAnvisa] === true
          const anvisaDaLinha = selecionado && !anvisaJaUsada ? selecionado.produto.anvisa : 0
          if (selecionado && !anvisaJaUsada) anvisaPorProduto[chaveAnvisa] = true
          const subtotal =
            totalProducao !== null && selecionado ? totalProducao + anvisaDaLinha : null

          return {
            item,
            sugestoes: sugestoesOrdenadas,
            selecionado,
            alerta: alertaVisivel,
            alertaIndustrializacao,
            industrializacao: opcoesIndustria,
            // F1: valores da linha quando a opção de industrialização é escolhida
            indOp,
            custoUnitInd,
            totalProducaoInd,
            subtotalInd,
            servicosMarcados,
            tamanho: rotulo,
            quantidade,
            objetivo,
            custoUnitario,
            totalProducao,
            anvisaDaLinha,
            subtotal,
            // E1: alerta de lote mínimo na Cotação (champion 18/10)
            alertaMinimoE1,
          }
        })
    )
  }, [produtos, selecoes, indEscolhidas, servicosPorLinha, cambio])

  // F1 (13/10): o Total Geral soma a linha de industrialização escolhida também.
  const totalGeral = linhas.reduce(
    (acc, l) => acc + (l.indOp ? (l.subtotalInd ?? 0) : (l.subtotal ?? 0)),
    0,
  )

  return (
    <section className="space-y-4">
      <h3 className="text-base font-semibold border-b pb-1">Cotação</h3>
      <p className="text-sm text-muted-foreground">
        Agora vamos fazer o projeto para o cliente, conforme a solicitação acima.
      </p>
      {linhas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhum produto informado na Avaliação do Pedido ainda.
        </p>
      ) : (
        <div className="space-y-4">
          {linhas.map((l) => (
            <div key={l.item.id} className="border rounded-lg overflow-hidden">
              {/* Alerta de INDUSTRIALIZAÇÃO (objetivo de custo muito abaixo da Perfumaria) */}
              {l.alertaIndustrializacao && (
                <div className="bg-blue-50 border border-blue-300 text-blue-900 text-sm px-3 py-2 m-3 rounded space-y-3">
                  <p>{l.alertaIndustrializacao}</p>
                  {l.industrializacao && (
                    <IndustriaOpcoes
                      opcoes={l.industrializacao}
                      concPresumida={!/\d\s*%/.test(l.item.produto)}
                      cambio={cambio}
                      escolhida={l.indOp ?? null}
                      marcados={servicosPorLinha[l.item.id] ?? []}
                      setMarcados={(ids) => {
                        setServicosPorLinha((m) => ({ ...m, [l.item.id]: ids }))
                        // T-F2-005 (I5 do champion): serviços por linha PERSISTEM no item
                        // da Avaliação (com o pedido) — o motor de investimento os lê
                        // server-side. A lógica de custo da Cotação não muda (trava 16/09).
                        if (onServicosPorLinha) onServicosPorLinha(l.item.id, ids)
                      }}
                      onEscolher={(o) =>
                        setIndEscolhidas((m) => {
                          const novo = { ...m }
                          if (o) novo[l.item.id] = o
                          else delete novo[l.item.id]
                          return novo
                        })
                      }
                    />
                  )}
                </div>
              )}

              {/* Alerta ao vendedor (categoria ambígua ou uso não especificado) */}
              {l.alerta && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm px-3 py-2 m-3 rounded">
                  ⚠️ {l.alerta}
                </div>
              )}

              {/* E1 (champion 18/10): alerta de LOTE MÍNIMO na Cotação — pedido
                  convertido abaixo do mínimo do produto selecionado (regra de
                  precedência do champion 15/10, agora visível na seleção) */}
              {l.alertaMinimoE1 && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm px-3 py-2 m-3 rounded">
                  ⚠️ {l.alertaMinimoE1}
                </div>
              )}

              {/* Linha do CLIENTE — o que foi pedido na Avaliação do Pedido */}
              <div className="bg-muted/40 px-3 py-2 text-sm flex flex-wrap gap-x-6 gap-y-1">
                <span className="font-medium text-muted-foreground">Pedido do cliente:</span>
                <span>
                  <strong>{l.item.produto}</strong>
                </span>
                <span>
                  Tamanho: <strong>{l.item.tamanho || '—'}</strong>
                </span>
                <span>
                  Objetivo de custo:{' '}
                  <strong>
                    {l.item.objetivo_custo ? formatarMoeda(parseValor(l.item.objetivo_custo)) : '—'}
                  </strong>
                </span>
                <span>
                  Quantidade: <strong>{l.item.quantidade || '—'}</strong>
                </span>
                {l.item.referencia && (
                  <span>
                    Referência: <strong>{l.item.referencia}</strong>
                  </span>
                )}
              </div>

              {/* Sugestão de produto da tabela (o vendedor seleciona) */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="text-left px-3 py-2 font-medium">ID</th>
                      <th className="text-left px-3 py-2 font-medium min-w-[280px]">
                        Produto (sugestões da tabela)
                      </th>
                      <th className="text-left px-3 py-2 font-medium">mL ou gramas</th>
                      <th className="text-right px-3 py-2 font-medium">Valor unitário</th>
                      <th className="text-right px-3 py-2 font-medium">Qtd. a produzir</th>
                      <th className="text-right px-3 py-2 font-medium">Total da produção</th>
                      <th className="text-right px-3 py-2 font-medium">Valor da Anvisa</th>
                      <th className="text-right px-3 py-2 font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t">
                      <td className="px-3 py-2">
                        {/* F1: opção de industrialização escolhida preenche a linha —
                            ID REAL da tabela jan-2025 (champion 14/10): MO do tipo
                            (ex.: perfume = 13650); nunca rótulo interno "IND-". */}
                        {l.indOp
                          ? l.indOp.idTabela || '—'
                          : l.selecionado
                            ? l.selecionado.produto.id
                            : '—'}
                      </td>
                      <td className="px-3 py-2 min-w-[280px]">
                        {/* F1: opção de industrialização escolhida — mostra a escolha */}
                        {l.indOp ? (
                          <div className="text-sm">
                            <div className="font-medium">
                              {l.item.produto} — Industrialização ({l.indOp.base}
                              {l.indOp.fragCliente ? ', fragrância do cliente' : ''})
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {l.indOp.fragCliente
                                ? 'Fragrância fornecida pelo cliente (não entra no custo Florus)'
                                : `Fragrância US$ ${l.indOp.usdFrag}/kg @ ${Math.round(l.indOp.conc * 100)}%`}{' '}
                              ·{' '}
                              {l.servicosMarcados.length > 0
                                ? `${l.servicosMarcados.length} serviço(s) incluído(s)`
                                : 'sem serviços de acabamento'}
                            </div>
                          </div>
                        ) : l.sugestoes.length > 0 ? (
                          <Select
                            value={selecoes[l.item.id]?.idx ?? ''}
                            onValueChange={(v) => {
                              const s = l.sugestoes.find((x) => x.idx === v)
                              if (s) {
                                setSelecoes((m) => ({
                                  ...m,
                                  [l.item.id]: { idx: v, desc: l.item.produto },
                                }))
                                // E2: a seleção da Cotação grava o produto da tabela
                                // no item da Avaliação (persistente, audita no pedido)
                                if (onSelecionarProduto)
                                  onSelecionarProduto(l.item.id, s.produto.id)
                                // T-F2-005 emenda do champion (20/10): grava também a
                                // Mão-de-obra (fórmula travada, G ≤300mL / H >300mL) e a
                                // Anvisa (valor POR PRODUTO — 1×, não diluído) no item.
                                // O motor de investimento lê estes valores server-side.
                                // MO calculada do PRODUTO ESCOLHIDO (s.produto) — no clique,
                                // l.custoUnitario ainda é null (a linha só calcula depois
                                // da seleção); a fórmula é a mesma travada da Cotação.
                                const tamanhoNum =
                                  parseFloat(String(l.item.tamanho).replace(',', '.')) || 0
                                const moEscolhida =
                                  tamanhoNum <= 300
                                    ? s.produto.mao_obra_ate_300ml
                                    : s.produto.mao_obra_mais_300ml
                                if (onValoresPorLinha)
                                  onValoresPorLinha(
                                    l.item.id,
                                    String(moEscolhida ?? ''),
                                    String(s.produto.anvisa ?? ''),
                                  )
                              }
                            }}
                          >
                            <SelectTrigger className="h-8">
                              <SelectValue
                                placeholder={
                                  l.selecionado
                                    ? l.selecionado.produto.descricao
                                    : 'Selecione o produto da tabela'
                                }
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {l.sugestoes.map((s) => (
                                <SelectItem key={s.idx} value={s.idx}>
                                  {s.produto.descricao} — {formatarMoeda(s.custoUnitario)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <span className="text-muted-foreground text-xs">
                            Nenhum produto compatível — revise a descrição
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">{l.tamanho || '—'}</td>
                      <td className="px-3 py-2 text-right">
                        {formatarMoeda(l.indOp ? l.custoUnitInd : l.custoUnitario)}
                      </td>
                      <td className="px-3 py-2 text-right">{l.quantidade ?? '—'}</td>
                      <td className="px-3 py-2 text-right">
                        {formatarMoeda(l.indOp ? l.totalProducaoInd : l.totalProducao)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {l.indOp
                          ? formatarMoeda(INDUSTRIALIZACAO?.anvisa ?? null)
                          : formatarMoeda(l.selecionado ? (l.anvisaDaLinha ?? 0) : null)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">
                        {formatarMoeda(l.indOp ? l.subtotalInd : l.subtotal)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {/* Total Geral */}
          <div className="border rounded-lg">
            <table className="w-full text-sm">
              <tfoot>
                <tr className="border-t bg-muted/50 font-semibold">
                  <td className="px-3 py-2 text-right">Total Geral</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(totalGeral)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Emenda champion (12/10): câmbio CONFIRMADO pelo vendedor — indicado com fonte
              e data; ele confirma ou digita outro. Vencido (>1 dia) pede confirmação. */}
          {(linhas.some((l) => l.industrializacao) || cambioConfirmado !== null) && (
            <div className="border rounded-lg bg-muted/30 px-3 py-2 text-sm flex flex-wrap items-center gap-3">
              <span className="text-muted-foreground">Câmbio para fragrância (US$ → R$):</span>
              <span className="font-medium">{CAMBIO_FONTE}</span>
              {cambioConfirmado !== null && cambioConfirmado !== CAMBIO_VALOR && (
                <span className="font-medium">
                  (confirmado pelo vendedor: R$ {cambioConfirmado.toFixed(2)})
                </span>
              )}
              <Input
                className="w-28 h-8"
                placeholder="Outro câmbio"
                inputMode="decimal"
                value={cambioDigitado}
                onChange={(e) => setCambioDigitado(e.target.value)}
              />
              <Button variant="outline" size="sm" className="h-8" onClick={confirmarCambio}>
                Confirmar câmbio
              </Button>
              {CAMBIO_IDADE_DIAS > 1 && cambioConfirmado === null && (
                <span className="text-amber-700">
                  Câmbio vencido — confirme ou digite o valor de hoje.
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// Emenda champion (12/10): tabela das opções de Industrialização — base + fragrância
// (US$/kg com conversão R$) + concentração + custo Florus + custo fragrância + TOTAL,
// mais os serviços de acabamento marcados pelo vendedor (custo final p/ aprovar/revisar).
function IndustriaOpcoes({
  opcoes,
  concPresumida,
  cambio,
  onEscolher,
  escolhida,
  marcados,
  setMarcados,
}: {
  opcoes: OpcaoIndustrializacao[]
  concPresumida: boolean
  cambio: number
  onEscolher: (o: OpcaoIndustrializacao | null) => void
  escolhida: OpcaoIndustrializacao | null
  // Debug 13/10 (champion: serviços marcados não entravam no cálculo): o estado
  // dos serviços vive na Cotação (servicosPorLinha, por linha) — o estado local
  // aqui fazia a marcação aparecer na tela mas NUNCA chegar à linha da Cotação.
  marcados: string[]
  setMarcados: (ids: string[]) => void
}) {
  const servicosDisponiveis: ServicoAcabamento[] = (tabelaCustos.servicos ??
    []) as ServicoAcabamento[]
  const servicoValor = (id: string) => servicosDisponiveis.find((s) => s.id === id)?.mao_obra ?? 0
  const totalServicos = marcados.reduce((acc, id) => acc + servicoValor(id), 0)

  return (
    <div className="space-y-2">
      <table className="w-full text-xs border rounded overflow-hidden">
        <thead>
          <tr className="bg-blue-100/60">
            <th className="text-left px-2 py-1 font-medium">Opção</th>
            <th className="text-left px-2 py-1 font-medium">Base</th>
            <th className="text-left px-2 py-1 font-medium">Fragrância</th>
            <th className="text-right px-2 py-1 font-medium">Florus</th>
            <th className="text-right px-2 py-1 font-medium">Fragrância</th>
            <th className="text-right px-2 py-1 font-medium">Total/un</th>
            <th className="text-right px-2 py-1 font-medium">Escolher</th>
          </tr>
        </thead>
        <tbody>
          {opcoes.map((o) => (
            <tr
              key={o.rotulo}
              className={'border-t ' + (escolhida?.rotulo === o.rotulo ? 'bg-blue-100/70' : '')}
            >
              <td className="px-2 py-1 font-medium">
                {o.rotulo}
                {o.fragCliente && (
                  <span className="block text-muted-foreground">
                    Fragrância não entra no custo — cliente envia
                  </span>
                )}
              </td>
              <td className="px-2 py-1">
                {o.base} (R$ {o.baseKg.toFixed(0)}/kg)
              </td>
              <td className="px-2 py-1">
                {o.fragCliente ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <>
                    US$ {o.usdFrag}/kg ≈ R$ {(o.usdFrag * cambio).toFixed(0)}/kg @{' '}
                    {Math.round(o.conc * 100)}%
                    {concPresumida && <span className="text-muted-foreground"> (padrão)</span>}
                  </>
                )}
              </td>
              <td className="px-2 py-1 text-right">{formatarMoeda(o.custoFlorus)}</td>
              <td className="px-2 py-1 text-right">
                {o.fragCliente ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  formatarMoeda(o.custoFrag)
                )}
              </td>
              <td className="px-2 py-1 text-right font-semibold">{formatarMoeda(o.custoTotal)}</td>
              <td className="px-2 py-1 text-right">
                {/* F1 (champion 13/10): a opção é SELECIONÁVEL — preenche a linha da Cotação */}
                {escolhida?.rotulo === o.rotulo ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => onEscolher(null)}
                  >
                    Remover
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => onEscolher(o)}
                  >
                    Usar esta opção
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {servicosDisponiveis.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            Serviços de acabamento (marque os necessários):
          </span>
          {servicosDisponiveis.map((s) => (
            <label key={s.id} className="flex items-center gap-1 text-xs">
              <Checkbox
                checked={marcados.includes(s.id)}
                onCheckedChange={(v) =>
                  setMarcados(v ? [...marcados, s.id] : marcados.filter((x) => x !== s.id))
                }
              />
              {s.descricao.split(' - ')[0].replace('Serviço de ', '')} ({formatarMoeda(s.mao_obra)})
            </label>
          ))}
          {marcados.length > 0 && (
            <span className="text-xs font-medium">
              + {formatarMoeda(totalServicos)}/un — confira o custo final antes de aprovar.
            </span>
          )}
        </div>
      )}
      <p className="text-xs text-blue-800/80">
        Fixação e característica da fragrância (ex.: alta fixação, leve/refrescante) ficam anotadas
        em "Sobre o projeto" — são características, não qualidade. Serviço sem valor na tabela (ex.:
        corte de válvula): consulte a equipe técnica — nunca inventar valor.
      </p>
    </div>
  )
}
