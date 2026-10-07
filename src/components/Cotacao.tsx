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

import { useMemo, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
  anvisa: number
  mao_obra_ate_300ml: number
  mao_obra_mais_300ml: number
}

// Perfumaria (tabela com a fragrância incluída) e Industrialização (cliente fornece
// fragrância/frasco/tampa/válvula/caixa) — emenda champion 07/10/2026.
interface ProdutoPerfumaria {
  id: string
  descricao: string
  valor_kg: number
  anvisa: number
  mao_obra_faixas: Record<string, number>
}

interface Industrializacao {
  faturamento_minimo: number
  anvisa: number
  mao_de_obra: Record<string, Record<string, number>>
  bases: Record<string, number>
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

// Extrai o número do tamanho: "30g" -> 30, "500mL" -> 500, "1L" -> 1000
function extrairTamanho(tamanho: string): { numero: number | null; rotulo: string } {
  if (!tamanho || !tamanho.trim()) return { numero: null, rotulo: '' }
  const s = tamanho.trim().toLowerCase()
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|g|kg|un|unid)?/)
  if (!m) return { numero: null, rotulo: s }
  let num = parseFloat(m[1].replace(',', '.'))
  const unidade = m[2] || ''
  let rotulo = s
  switch (unidade) {
    case 'l':
      num *= 1000
      rotulo = `${num} mL`
      break
    case 'kg':
      num *= 1000
      rotulo = `${num} g`
      break
    default:
      rotulo = s
  }
  return { numero: isNaN(num) ? null : num, rotulo }
}

// Parse de valor monetário brasileiro ("1.500,00" -> 1500)
function parseValor(valor: string): number {
  if (!valor) return NaN
  let s = valor.trim().replace(/[R$\s]/g, '')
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
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
}

// ---------- Tolerância a erros de digitação, sinônimos e hífens ----------
// O vendedor pode digitar errado ("áuga micealr", "bronzeador", "enxuaguante"),
// omitir acentos ("pos barba") ou variar hífens ("pós-barba"/"pósbarba").

// Distância Damerau-Levenshtein (cobre inserção, remoção, substituição e
// transposição de adjacentes — ex.: "micealr" vs "micelar").
function distanciaEdicao(a: string, b: string): number {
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

// Singularização simples ("hidratantes" -> "hidratante")
function singular(w: string): string {
  return w.replace(/es$/, '').replace(/s$/, '')
}

// Duas palavras são "a mesma" com tolerância: igual, plural, substring longa
// (bronzeador em autobronzeador) ou 1-2 erros de digitação conforme o tamanho.
function palavraParecida(a: string, b: string): boolean {
  if (a === b) return true
  const sa = singular(a)
  const sb = singular(b)
  if (sa === sb) return true
  const n = Math.min(a.length, b.length)
  if (n >= 5 && (b.includes(a) || a.includes(b))) return true
  if (n < 4) return false
  const tol = n >= 8 ? 2 : 1
  return distanciaEdicao(sa, sb) <= tol
}

// Janela multi-palavra: fuzzy só com tamanhos próximos
// (evita "gel de" casar com "gel dental")
function janelaCasa(janela: string, alvo: string): boolean {
  if (janela === alvo) return true
  if (Math.abs(janela.length - alvo.length) > 2) return false
  return palavraParecida(janela, alvo)
}

// ---------- Categoria do produto (regra do champion) ----------
// Só se pode sugerir produtos da MESMA categoria do que foi pedido na Avaliação:
// shampoo → só shampoo; máscara capilar → só máscara capilar (nunca facial/corporal);
// soro/sérum facial → só facial; perfume NUNCA se mistura com body splash,
// colônia ou aromatizador de ambientes.
// A categoria é o substantivo principal + qualificador (capilar/facial/corporal/...).
// Cada categoria aceita variantes/sinônimos; normalização já remove acentos e hífens.
const CATEGORIAS: [string[], string, RegExp | null][] = [
  [['mascara'], 'mascara', null],
  [['shampoo', 'xampu'], 'shampoo', null],
  [['condicionador'], 'condicionador', null],
  [['body splash'], 'body_splash', null],
  [['aromatizador'], 'aromatizador', null],
  [['colonia'], 'colonia', null],
  [['perfume'], 'perfume', null],
  [['serum', 'soro'], 'serum', null],
  [['leave in'], 'leave_in', null],
  [['esfoliante'], 'esfoliante', null],
  // "protetor solar": "solar" é parte do nome da categoria, NÃO linha de uso
  // (antes "Protetor Solar" gerava qual 'solar' e conflitava com 'facial')
  [['protetor solar', 'protetor'], 'protetor_solar', null],
  [['tonico'], 'tonico', null],
  [['sabonete'], 'sabonete', null],
  [['desodorante'], 'desodorante', null],
  [['ampola'], 'ampola', null],
  [['manteiga'], 'manteiga', null],
  [['agua micelar', 'micelar'], 'agua_micelar', null],
  [['cleansing oil', 'cleansing'], 'cleansing_oil', null],
  [['autobronzeador', 'bronzeador'], 'autobronzeador', null],
  [['enxaguatorio', 'enxaguante'], 'enxaguatorio', null],
  [['gel dental'], 'gel_dental', null],
  [['espuma'], 'espuma', null],
  [['oleo'], 'oleo', /^olh/],
  [['gel'], 'gel', null],
  [['locao', 'locacao'], 'locacao', null],
  [['creme'], 'creme', null],
  [['hidratante'], 'hidratante', null],
]

// Usos (linhas de produto) declarados na descrição — TODOS eles, pois um
// produto pode ser multiuso ("Facial e Corporal", "Cabelo, Corpo e Rosto").
// "solar" não é uso; "pós-barba" em qualquer grafia é uso 'barba'.
function usosDe(s: string): string[] {
  if (/pos ?barba|posbarba/.test(s)) return ['barba']
  const palavras = s.split(' ')
  const tem = (variantes: string[], excluir?: RegExp): boolean =>
    palavras.some(
      (w) =>
        w.length >= 3 &&
        !(excluir && excluir.test(w)) &&
        variantes.some((v) => palavraParecida(w, v)),
    )
  const usos: string[] = []
  if (tem(['capilar', 'cabelo'])) usos.push('capilar')
  if (tem(['facial', 'face', 'rosto'])) usos.push('facial')
  if (tem(['corporal', 'corpo'])) usos.push('corporal')
  if (tem(['intimo'])) usos.push('intimo')
  if (tem(['olhos', 'olho', 'olheiras'], /^oleo/)) usos.push('olhos')
  if (tem(['maos', 'mao'])) usos.push('maos')
  if (tem(['pes'])) usos.push('pes')
  if (tem(['bucal'])) usos.push('bucal')
  if (tem(['barba'])) usos.push('barba')
  if (tem(['cilios'])) usos.push('cilios')
  if (tem(['ambiente'])) usos.push('ambiente')
  return usos
}

function categoriaDe(descricao: string): { noun: string; usos: string[] } | null {
  const s = normalizar(descricao)
  if (!s) return null
  const palavras = s.split(' ')
  const juncao = palavras.join('')
  for (const [variantes, id, excluir] of CATEGORIAS) {
    for (const variante of variantes) {
      const v = normalizar(variante)
      const vPalavras = v.split(' ')
      let achou = false
      if (vPalavras.length === 1) {
        achou = palavras.some((w) => !(excluir && excluir.test(w)) && palavraParecida(w, v))
      } else {
        const vJoin = vPalavras.join('')
        achou =
          juncao.includes(vJoin) ||
          palavras.some((_, i) =>
            janelaCasa(palavras.slice(i, i + vPalavras.length).join(''), vJoin),
          )
      }
      if (achou) return { noun: id, usos: usosDe(s) }
    }
  }
  return null
}

// Rótulo legível do substantivo da categoria (para alertas ao vendedor)
const ROTULO_NOUN: Record<string, string> = {
  mascara: 'máscara',
  shampoo: 'shampoo',
  condicionador: 'condicionador',
  body_splash: 'body splash',
  aromatizador: 'aromatizador',
  colonia: 'colônia',
  perfume: 'perfume',
  serum: 'soro/sérum',
  leave_in: 'leave-in',
  esfoliante: 'esfoliante',
  protetor: 'protetor',
  protetor_solar: 'protetor solar',
  tonico: 'tônico',
  sabonete: 'sabonete',
  desodorante: 'desodorante',
  ampola: 'ampola',
  manteiga: 'manteiga',
  oleo: 'óleo',
  gel: 'gel',
  locacao: 'loção',
  creme: 'creme',
  hidratante: 'hidratante',
  espuma: 'espuma',
  agua_micelar: 'água micelar',
  cleansing_oil: 'cleansing oil',
  autobronzeador: 'autobronzeador',
  enxaguatorio: 'enxaguatório',
  gel_dental: 'gel dental',
}

// Rótulo legível do qualificador (para alertas ao vendedor)
const ROTULO_QUAL: Record<string, string> = {
  capilar: 'capilar',
  facial: 'facial',
  corporal: 'corporal',
  intimo: 'íntimo',
  olhos: 'para os olhos',
  maos: 'para as mãos',
  pes: 'para os pés',
  solar: 'solar',
  bucal: 'bucal',
  barba: 'para barba',
  cilios: 'para cílios',
  ambiente: 'de ambiente',
}

// Compatibilidade: mesma categoria; usos conflitantes bloqueiam
// (máscara capilar NUNCA casa com máscara facial; sérum facial nunca com
// sérum de olhos). Produto MULTIUSO ("Facial e Corporal") atende qualquer
// um dos usos declarados. Pedido sem uso declarado aceita todos os usos.
function mesmaCategoria(pedido: string, candidato: string): boolean {
  const a = categoriaDe(pedido)
  const b = categoriaDe(candidato)
  if (!a || !b) return false
  if (a.noun !== b.noun) return false
  if (a.usos.length > 0 && b.usos.length > 0 && !a.usos.some((u) => b.usos.includes(u)))
    return false
  return true
}

function formatarMoeda(v: number | null): string {
  if (v === null || isNaN(v)) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Tabela indexada com chave única (IDs podem se repetir na planilha)
const TABELA: (ProdutoTabela & { idx: string })[] = tabelaCustos.produtos.map((p, i) => ({
  ...p,
  idx: `t-${i}`,
}))

// ---------- Perfumaria e Industrialização (emenda champion 07/10/2026) ----------
// Perfumaria: custo com a fragrância incluída — (valor_kg/1000)×volume + mão-de-obra da faixa.
// Industrialização: cliente fornece fragrância, frasco, tampa, válvula, válvula e caixa;
// custo Florus = base×volume×(1−concentração) + mão-de-obra da faixa + celofane (R$ 1).
// Fonte: planilha "Calculando o Custo de Perfume" do champion — validada centavo a centavo.
const PERFUMARIA: ProdutoPerfumaria[] = tabelaCustos.perfumaria ?? []
const INDUSTRIALIZACAO = tabelaCustos.industrializacao ?? null

// Limiar do alerta definido pelo champion (07/10): objetivo 35% ABAIXO do custo da
// tabela de Perfumaria → alerta e sugerir Industrialização (Premium/Standard/Popular).
const LIMIAR_ABAIXO = 0.35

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

// Tipo de produto de perfumaria pela descrição pedida; null se não é perfumaria.
function tipoPerfumaria(descricao: string): string | null {
  const s = normalizar(descricao)
  if (/\bperfume\b|\bperfumes\b/.test(s)) return 'perfume'
  if (/body splash|bodysplash/.test(s)) return 'body_splash'
  if (/aromatizador/.test(s)) return 'aromatizador'
  return null
}

interface CotacaoProps {
  produtos: ItemProduto[]
}

export default function Cotacao({ produtos }: CotacaoProps) {
  // Emenda champion (29/09): confirmação por linha = { idx do produto escolhido,
  // descrição pedida no momento da confirmação }. Guardar a descrição permite o
  // alerta VOLTAR se o vendedor mudar a descrição depois de confirmar (nova
  // orientação precisa de nova confirmação).
  const [selecoes, setSelecoes] = useState<Record<string, { idx: string; desc: string }>>({})

  const linhas = useMemo(() => {
    return produtos
      .filter((item) => item.produto.trim())
      .map((item) => {
        const { numero, rotulo } = extrairTamanho(item.tamanho || '')
        const objetivo = parseValor(item.objetivo_custo || '')
        const quantidade = item.quantidade
          ? parseInt(item.quantidade.replace(/\D/g, ''), 10) || null
          : null

        // Sugestões: SOMENTE produtos da mesma categoria do que foi pedido
        // (regra do champion: shampoo → shampoo; máscara capilar → máscara capilar;
        // perfume nunca se mistura com body splash/colônia/aromatizador).
        const palavras = normalizar(item.produto)
          .split(' ')
          .filter((w) => w.length > 2)
        const sugestoes: Sugestao[] = TABELA.map((p) => {
          const desc = normalizar(p.descricao)
          // score só ordena DENTRO da categoria (afinidade de palavras)
          const score = palavras.filter((w) => desc.includes(w)).length
          const maoObra =
            numero !== null ? (numero <= 300 ? p.mao_obra_ate_300ml : p.mao_obra_mais_300ml) : null
          const custoUnitario =
            numero !== null ? (p.valor_kg / 1000) * numero + (maoObra ?? 0) : null
          return { idx: p.idx, produto: p, score, custoUnitario }
        }).filter((s) => mesmaCategoria(item.produto, s.produto.descricao))

        // Alertas ao vendedor (regra do champion):
        // 1) categoria não identificada → alerta e sem sugestões;
        // 2) pedido sem uso definido (ex.: só "soro" ou só "perfume") e a tabela
        //    tem a mesma categoria em MAIS DE UM uso (capilar/facial/corporal...)
        //    → alerta pedindo para especificar; sem sugestões (não mistura);
        // 3) pedido sem uso definido mas todos os candidatos são do mesmo uso
        //    → mostra as sugestões com alerta para confirmar.
        const catPedido = categoriaDe(item.produto)
        const palavrasPedido = item.produto
          .toLowerCase()
          .split(/[\s,;/-]+/)
          .map((w) => normalizar(w))
          .filter((w) => w.length > 2)
        // Usos declarados por cada candidato (um produto pode ter vários)
        const usosCandidatos = sugestoes.map((s) => categoriaDe(s.produto.descricao)?.usos ?? [])
        // Linhas distintas presentes nas sugestões (para o alerta informativo)
        const linhasDistintas = Array.from(new Set(usosCandidatos.flat()))
        // Pedido declara uso? (ex.: "sérum facial" declarou; "soro" não)
        const pedidoDeclaraUso = (catPedido?.usos.length ?? 0) > 0
        let alerta: string | null = null
        if (!catPedido) {
          alerta =
            'Não foi possível identificar a categoria do produto. Revise a descrição na Avaliação do Pedido (ex.: shampoo, condicionador, máscara capilar, perfume, soro facial).'
          sugestoes.length = 0
        } else if (!pedidoDeclaraUso && linhasDistintas.length > 1) {
          const usos = linhasDistintas.map((q) => ROTULO_QUAL[q] ?? q).join(', ')
          const noun = ROTULO_NOUN[catPedido.noun] ?? catPedido.noun
          // Categoria identificável, linha (uso) não especificada: mostra TODAS as
          // sugestões da categoria (ordenadas por proximidade do objetivo de custo)
          // e apenas informa as linhas disponíveis — sem bloquear.
          alerta = `Existem ${noun} para mais de uma linha (${usos}). As sugestões abaixo cobrem todas as linhas — escolha a mais próxima do pedido ou especifique a linha na Avaliação do Pedido para refinar.`
        } else if (!pedidoDeclaraUso && linhasDistintas.length === 1) {
          alerta = `As sugestões abaixo são para uso ${ROTULO_QUAL[linhasDistintas[0]] ?? linhasDistintas[0]}. Confirme se é esse o produto que o cliente pediu.`
        }

        // Emenda champion (07/10/2026) — INDUSTRIALIZAÇÃO DE PERFUMARIA:
        // perfume/body splash/aromatizador com objetivo de custo unitário MUITO
        // ABAIXO da tabela de Custos de Perfumaria (que inclui a fragrância) →
        // alertar que o objetivo está baixo e sugerir Industrialização nas opções
        // Premium/Standard/Popular. Limiar: objetivo < 65% do custo da tabela
        // (35% abaixo) — definido pelo champion em 07/10/2026.
        // Concentração e volume do frasco são obrigatórios do cliente: sem eles
        // (ou sem faixa de mão-de-obra ofertada) o custo não é calculável e o
        // alerta pede o dado — nunca inventa.
        const tipoPerf = tipoPerfumaria(item.produto)
        let alertaIndustrializacao: string | null = null
        let industrializacao: SugestaoIndustrializacao[] | null = null
        if (tipoPerf && !isNaN(objetivo) && objetivo > 0 && numero !== null) {
          // custo de referência: menor da tabela de Perfumaria para o MESMO tipo de
          // produto (perfume × body splash × aromatizador) na mesma faixa — comparar
          // perfume com body splash rebaixaria a referência e esconderia o alerta.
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
            // concentração exigida do cliente — sem ela não calcula
            const concMatch = item.produto.toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*%/)
            const concentracao = concMatch ? parseFloat(concMatch[1].replace(',', '.')) / 100 : null
            if (concentracao === null) {
              alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). Nesse caso o ideal é o formato de INDUSTRIALIZAÇÃO (o cliente fornece a fragrância). Para calcular, informe a concentração da fragrância (ex.: "20%") e confirme o tamanho do frasco na Avaliação do Pedido.`
            } else {
              const bases = INDUSTRIALIZACAO?.bases ?? {}
              industrializacao = Object.entries(bases)
                .map(([nivel, baseKg]) => ({
                  nivel,
                  custoUnitario: custoIndustrializacao(tipoPerf, numero, concentracao, baseKg),
                }))
                .filter(
                  (x): x is { nivel: string; custoUnitario: number } => x.custoUnitario !== null,
                )
                .map((x) => ({ nivel: x.nivel, custoUnitario: x.custoUnitario as number }))
              if (industrializacao.length > 0) {
                const lista = industrializacao
                  .map((x) => `${x.nivel} ${formatarMoeda(x.custoUnitario)}/un`)
                  .join(' · ')
                alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). Nesse caso o ideal é o formato de INDUSTRIALIZAÇÃO — o cliente fornece fragrância, frasco, tampa, válvula e caixa, e o custo cai bastante. Sugestões (concentração ${Math.round(concentracao * 100)}%): ${lista}.`
              } else {
                alertaIndustrializacao = `⚠️ O objetivo de custo (R$ ${objetivo.toFixed(2)}) está muito abaixo do custo do ${rotuloTipo} na tabela de Perfumaria (R$ ${custoRef.toFixed(2)}). Nesse caso o ideal é o formato de INDUSTRIALIZAÇÃO, mas não há faixa de mão-de-obra ofertada para esse tamanho — confirme o tamanho do frasco ou consulte a equipe técnica.`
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
          const usosCand = categoriaDe(s.produto.descricao)?.usos ?? []
          const mesmoUso =
            usosPedido.length > 0 && usosCand.some((u) => usosPedido.includes(u)) ? 1 : 0
          const hits = palavrasPedido.filter((w) => desc.includes(w)).length
          return hits * 10 + mesmoUso
        }
        const porCusto = (a: Sugestao, b: Sugestao): number => {
          if (!isNaN(objetivo) && objetivo > 0) {
            const da = a.custoUnitario !== null ? Math.abs(a.custoUnitario - objetivo) : Infinity
            const db = b.custoUnitario !== null ? Math.abs(b.custoUnitario - objetivo) : Infinity
            if (da !== db) return da - db
          }
          return b.score - a.score
        }
        sugestoes.sort((a, b) => afinidade(b) - afinidade(a) || porCusto(a, b))

        const selecionadoIdx = selecoes[item.id]?.idx ?? sugestoes[0]?.idx ?? ''
        const selecionado = sugestoes.find((s) => s.idx === selecionadoIdx) ?? null
        // Emenda champion (29/09): o alerta orienta a ESCOLHA — some quando o vendedor
        // ABRIR o seletor e CONFIRMAR o produto (mesmo que seja o já sugerido) e volta
        // se a descrição pedida mudar depois da confirmação. O seletor vem pré-preenchido
        // com a sugestão, por isso a confirmação é capturada em onOpenChange (abrir +
        // fechar sem trocar = confirmou) e não só em onValueChange.
        const conf = selecoes[item.id]
        const selecaoValida = !!conf && conf.desc === item.produto
        const alertaVisivel = alerta && !selecaoValida ? alerta : null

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
        const subtotal =
          totalProducao !== null && selecionado ? totalProducao + selecionado.produto.anvisa : null

        return {
          item,
          sugestoes,
          selecionado,
          alerta: alertaVisivel,
          alertaIndustrializacao,
          industrializacao,
          tamanho: rotulo,
          quantidade,
          objetivo,
          custoUnitario,
          totalProducao,
          subtotal,
        }
      })
  }, [produtos, selecoes])

  const totalGeral = linhas.reduce((acc, l) => acc + (l.subtotal ?? 0), 0)

  return (
    <section className="space-y-4">
      <h3 className="text-base font-semibold border-b pb-1">Cotação</h3>
      <p className="text-sm text-muted-foreground">
        Agora vamos fazer o projeto para o cliente, conforme a solicitação acima.
      </p>
      {linhas.length === 0 ? (
        <div className="border rounded-lg px-3 py-4 text-center text-sm text-muted-foreground">
          Adicione produto(s) na Avaliação do Pedido para gerar a cotação.
        </div>
      ) : (
        <div className="space-y-4">
          {linhas.map((l) => (
            <div key={l.item.id} className="border rounded-lg overflow-hidden">
              {/* Alerta de INDUSTRIALIZAÇÃO (objetivo de custo muito abaixo da Perfumaria) */}
              {l.alertaIndustrializacao && (
                <div className="bg-blue-50 border border-blue-300 text-blue-900 text-sm px-3 py-2 m-3 rounded">
                  {l.alertaIndustrializacao}
                </div>
              )}

              {/* Alerta ao vendedor (categoria ambígua ou uso não especificado) */}
              {l.alerta && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm px-3 py-2 m-3 rounded">
                  ⚠️ {l.alerta}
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
                    <tr className="border-t align-top">
                      <td className="px-3 py-2 font-mono text-xs">
                        {l.selecionado?.produto.id || '—'}
                      </td>
                      <td className="px-3 py-2">
                        {l.sugestoes.length === 0 ? (
                          <span className="text-xs text-yellow-800 bg-yellow-50 border border-yellow-200 rounded px-2 py-1">
                            Nenhum produto compatível — revise a descrição na Avaliação do Pedido
                          </span>
                        ) : (
                          <Select
                            value={l.selecionado?.idx ?? ''}
                            onValueChange={(idx) =>
                              setSelecoes((prev) => ({
                                ...prev,
                                [l.item.id]: { idx, desc: l.item.produto },
                              }))
                            }
                            onOpenChange={(abriu) => {
                              // Confirmou ao fechar o seletor sem trocar (mesmo produto
                              // sugerido): registra a confirmação da descrição atual.
                              if (!abriu && l.sugestoes.length > 0) {
                                setSelecoes((prev) => ({
                                  ...prev,
                                  [l.item.id]: {
                                    idx: prev[l.item.id]?.idx ?? l.selecionado?.idx ?? '',
                                    desc: l.item.produto,
                                  },
                                }))
                              }
                            }}
                          >
                            <SelectTrigger className="w-full min-w-[260px]">
                              <SelectValue placeholder="Selecione o produto" />
                            </SelectTrigger>
                            <SelectContent>
                              {l.sugestoes.map((s) => (
                                <SelectItem key={s.idx} value={s.idx}>
                                  {s.produto.descricao}
                                  {s.custoUnitario !== null
                                    ? ` — ${formatarMoeda(s.custoUnitario)}/un`
                                    : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </td>
                      <td className="px-3 py-2">{l.tamanho || '—'}</td>
                      <td className="px-3 py-2 text-right">{formatarMoeda(l.custoUnitario)}</td>
                      <td className="px-3 py-2 text-right">{l.quantidade ?? '—'}</td>
                      <td className="px-3 py-2 text-right">{formatarMoeda(l.totalProducao)}</td>
                      <td className="px-3 py-2 text-right">
                        {formatarMoeda(l.selecionado ? l.selecionado.produto.anvisa : null)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">
                        {formatarMoeda(l.subtotal)}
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
        </div>
      )}
    </section>
  )
}
