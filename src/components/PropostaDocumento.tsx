/* T-F3-003 — Documento da proposta (render do snapshot congelado).
   O layout segue a Proposta Comercial 2026-0212: cabeçalho da Florus, seções na ordem
   aprovada e, dentro da seção de investimento, a TABELA DE PRODUTOS com R$ unidade,
   R$ produção, ANVISA e TOTAL — mais o total do projeto.
   As seções de ALERTA ao cliente (embalagens, desistência, prazo, pagamento, o que não
   está incluído, totais) saem destacadas em VERDE, como no documento original — foi o
   ponto que o champion pediu atenção em 29/10.
   Imprime pelo próprio navegador (Cmd+P → Salvar como PDF): a classe `proposta-print`
   esconde o resto da aplicação no @media print. */
import {
  CONDICOES_PADRAO,
  ehSecaoDeAlerta,
  fmtBRL,
  fmtData,
  fmtNum,
  parseJson,
  type AmostraProposta,
  type BlocoProposta,
  type CondicoesProposta,
  type LinhaProposta,
  type Proposta,
  type TotaisProposta,
} from '@/lib/propostas'

/** Edição das amostras DENTRO da tabela do documento (pedido do champion 30/10: "não consegui
    mudar nenhum parâmetro: ID, Descrição do Produto, Lote e Validade"). A grade editável ficava
    em outro bloco, longe de onde ele olha; a tabela do documento era só leitura. */
export interface EdicaoAmostras {
  linhas: AmostraProposta[]
  onChange: (indice: number, campo: keyof AmostraProposta, valor: string | boolean) => void
  onAdicionar: () => void
  onRemover: (indice: number) => void
  onSalvar: () => void
  onCancelar: () => void
  salvando: boolean
}

interface Props {
  proposta: Proposta
  amostrasEditaveis?: EdicaoAmostras
}

/** Uma seção de texto do bloco: título em destaque e corpo, com as linhas de ALERTA
    (linhas em CAIXA ALTA do documento original) realçadas em verde. */
/** Tabela AMOSTRAS APROVADAS PELO CLIENTE — a mesma do documento Florus (2026-0212):
    ID · Descrição do produto · Lote · Validade, com o espaço para o cliente indicar e
    assinar. Correção do champion (30/10): indicar as amostras aprovadas é CONDIÇÃO para a
    proposta ser aceita — não é logística de fase posterior. */
function TabelaAmostras({
  amostras,
  edicao,
}: {
  amostras: AmostraProposta[]
  edicao?: EdicaoAmostras
}) {
  const editando = !!edicao
  const base = editando ? edicao.linhas : amostras
  const linhas: AmostraProposta[] =
    base.length > 0
      ? base
      : Array.from({ length: 4 }, () => ({
          produto_id: '',
          descricao: '',
          lote: '',
          validade: '',
          aprovada: false,
        }))
  return (
    <div className="mt-2 overflow-x-auto" id="amostras-tabela">
      {editando && (
        <p className="mb-1 rounded bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-900 ring-1 ring-sky-200">
          Modo de edição — altere ID, descrição, lote e validade direto nesta tabela, marque as
          aprovadas e clique em <strong>Salvar amostras</strong>. O cliente recebe esta tabela.
        </p>
      )}
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="bg-emerald-50 text-emerald-900">
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold w-16">
              Aprovada
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold">ID</th>
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold">
              Descrição do Produto
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold">Lote</th>
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold">
              Validade
            </th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((a, i) => (
            <tr key={i}>
              <td className="border border-neutral-200 px-2 py-1 text-center">
                {editando ? (
                  <input
                    type="checkbox"
                    checked={a.aprovada}
                    onChange={(e) => edicao.onChange(i, 'aprovada', e.target.checked)}
                  />
                ) : a.descricao || a.produto_id ? (
                  a.aprovada ? (
                    '☑'
                  ) : (
                    '☐'
                  )
                ) : (
                  '☐'
                )}
              </td>
              {editando ? (
                <>
                  <td className="border border-neutral-200 px-1 py-0.5">
                    <input
                      className="w-20 rounded border border-neutral-300 bg-white px-1 py-0.5 font-mono text-[12px] focus:border-sky-500 focus:outline-none print:border-0"
                      value={a.produto_id}
                      onChange={(e) => edicao.onChange(i, 'produto_id', e.target.value)}
                      aria-label="ID da amostra"
                    />
                  </td>
                  <td className="border border-neutral-200 px-1 py-0.5">
                    <input
                      className="w-full min-w-40 rounded border border-neutral-300 bg-white px-1 py-0.5 text-[12px] focus:border-sky-500 focus:outline-none print:border-0"
                      value={a.descricao}
                      onChange={(e) => edicao.onChange(i, 'descricao', e.target.value)}
                      aria-label="Descrição da amostra"
                    />
                  </td>
                  <td className="border border-neutral-200 px-1 py-0.5">
                    <input
                      className="w-24 rounded border border-neutral-300 bg-white px-1 py-0.5 text-[12px] focus:border-sky-500 focus:outline-none print:border-0"
                      value={a.lote}
                      onChange={(e) => edicao.onChange(i, 'lote', e.target.value)}
                      aria-label="Lote da amostra"
                    />
                  </td>
                  <td className="border border-neutral-200 px-1 py-0.5">
                    <input
                      className="w-24 rounded border border-neutral-300 bg-white px-1 py-0.5 text-[12px] focus:border-sky-500 focus:outline-none print:border-0"
                      value={a.validade}
                      placeholder="MM/AAAA"
                      onChange={(e) => edicao.onChange(i, 'validade', e.target.value)}
                      aria-label="Validade da amostra"
                    />
                  </td>
                  <td className="border border-neutral-200 px-1 py-0.5 text-center">
                    <button
                      type="button"
                      className="rounded px-1.5 py-0.5 text-[11px] text-red-700 hover:bg-red-50 print:hidden"
                      onClick={() => edicao.onRemover(i)}
                    >
                      Remover
                    </button>
                  </td>
                </>
              ) : (
                <>
                  <td className="border border-neutral-200 px-2 py-1 font-mono">
                    {a.produto_id || ''}
                  </td>
                  <td className="border border-neutral-200 px-2 py-1">{a.descricao || ''}</td>
                  <td className="border border-neutral-200 px-2 py-1">{a.lote || ''}</td>
                  <td className="border border-neutral-200 px-2 py-1">{a.validade || ''}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {editando ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[12px] font-medium hover:bg-neutral-50"
            onClick={edicao.onAdicionar}
          >
            + Adicionar amostra
          </button>
          <button
            type="button"
            className="rounded bg-emerald-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            onClick={edicao.onSalvar}
            disabled={edicao.salvando}
          >
            {edicao.salvando ? 'Salvando…' : 'Salvar amostras'}
          </button>
          <button
            type="button"
            className="rounded px-2 py-1 text-[12px] text-neutral-600 hover:bg-neutral-100"
            onClick={edicao.onCancelar}
          >
            Cancelar
          </button>
        </div>
      ) : (
        amostras.length === 0 && (
          <p className="mt-1 text-[11px] text-neutral-500">
            Tabela a preencher: o cliente indica neste quadro as amostras que aprovou.
          </p>
        )
      )}
    </div>
  )
}

function CorpoDoBloco({ corpo }: { corpo: string }) {
  const linhas = (corpo || '').split('\n')
  return (
    <div className="space-y-1">
      {linhas.map((linha, i) => {
        const t = linha.trim()
        if (!t) return <div key={i} className="h-2" />
        const maiuscula = t === t.toUpperCase() && t.length > 8 && /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(t)
        if (maiuscula) {
          return (
            <p
              key={i}
              className="rounded bg-emerald-50 px-2 py-1 text-[13px] font-semibold text-emerald-900 ring-1 ring-emerald-200"
            >
              {t}
            </p>
          )
        }
        if (t.startsWith('•') || t.startsWith('-')) {
          return (
            <p key={i} className="pl-3 text-[13px] text-neutral-800">
              {t}
            </p>
          )
        }
        return (
          <p key={i} className="text-[13px] text-neutral-800">
            {t}
          </p>
        )
      })}
    </div>
  )
}

const MARCADOR_AMOSTRAS = '{{amostras_aprovadas}}'

/** Quebra o corpo do bloco no marcador da tabela de amostras, preservando a ordem do texto.
    Se o marcador não existir (texto antigo), a tabela vai ao fim do bloco. */
function segmentos(corpo: string): { tipo: 'texto' | 'amostras'; texto?: string }[] {
  const bruto = corpo || ''
  if (bruto.indexOf(MARCADOR_AMOSTRAS) < 0) {
    return [{ tipo: 'texto', texto: bruto }, { tipo: 'amostras' }]
  }
  const partes = bruto.split(MARCADOR_AMOSTRAS)
  const saida: { tipo: 'texto' | 'amostras'; texto?: string }[] = []
  partes.forEach((p, i) => {
    if (p.trim()) saida.push({ tipo: 'texto', texto: p })
    if (i < partes.length - 1) saida.push({ tipo: 'amostras' })
  })
  return saida
}

export default function PropostaDocumento({ proposta, amostrasEditaveis }: Props) {
  const blocos = parseJson<BlocoProposta[]>(proposta.blocos, [])
  const linhas = parseJson<LinhaProposta[]>(proposta.produtos, [])
  const totais = parseJson<TotaisProposta>(proposta.totais, {
    formulacao: 0,
    anvisa: 0,
    servicos: 0,
    total: 0,
  })
  const amostras = parseJson<AmostraProposta[]>(proposta.amostras, [])
  const cond = parseJson<CondicoesProposta>(proposta.condicoes, {
    aceite_pct: CONDICOES_PADRAO.aceite_pct,
    termino_pct: CONDICOES_PADRAO.termino_pct,
    credito: 0,
    sinal_valor: 0,
    saldo_valor: 0,
    total: 0,
    padrao: CONDICOES_PADRAO,
    descricao: '',
  })

  const tabelaProdutos = (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="bg-emerald-50 text-emerald-900">
            <th className="border border-emerald-200 px-2 py-1 text-left font-semibold">
              Produto (ID e descrição)
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">
              Tamanho (mL/g)
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">
              R$ por unidade
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">
              Quantidade
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">
              R$ Produção
            </th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">ANVISA</th>
            <th className="border border-emerald-200 px-2 py-1 text-right font-semibold">TOTAL</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i}>
              <td className="border border-neutral-200 px-2 py-1">
                {l.produto_id ? (
                  <span className="font-mono text-neutral-500">{l.produto_id} </span>
                ) : null}
                {l.produto}
                {l.pendencias.length > 0 && (
                  <span className="block text-[11px] text-red-700">{l.pendencias.join(' · ')}</span>
                )}
              </td>
              <td className="border border-neutral-200 px-2 py-1 text-right">
                {l.tamanho ? fmtNum(l.tamanho) : '—'}
              </td>
              <td className="border border-neutral-200 px-2 py-1 text-right">
                {fmtBRL(l.unitario)}
              </td>
              <td className="border border-neutral-200 px-2 py-1 text-right">
                {l.quantidade ? fmtNum(l.quantidade) : '—'}
              </td>
              <td className="border border-neutral-200 px-2 py-1 text-right">
                {fmtBRL(l.producao)}
              </td>
              <td className="border border-neutral-200 px-2 py-1 text-right">{fmtBRL(l.anvisa)}</td>
              <td className="border border-neutral-200 px-2 py-1 text-right font-semibold">
                {fmtBRL(l.total)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-emerald-50 font-semibold text-emerald-900">
            <td className="border border-emerald-200 px-2 py-1" colSpan={4}>
              TOTAIS — soma de R$ Produção + soma de ANVISA
              {totais.servicos > 0 ? ' + serviços adicionais' : ''}
            </td>
            <td className="border border-emerald-200 px-2 py-1 text-right">
              {fmtBRL(totais.formulacao)}
            </td>
            <td className="border border-emerald-200 px-2 py-1 text-right">
              {fmtBRL(totais.anvisa)}
            </td>
            <td className="border border-emerald-200 px-2 py-1 text-right">
              {fmtBRL(totais.total)}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 text-[13px]">
        <span className="font-semibold">Investimento total do projeto: </span>
        <span className="font-bold">{fmtBRL(totais.total)}</span>
        {totais.servicos > 0 && (
          <span className="text-neutral-600">
            {' '}
            (inclui {fmtBRL(totais.servicos)} de serviços adicionais)
          </span>
        )}
      </p>
    </div>
  )

  return (
    <div
      id="proposta-documento"
      className="proposta-print mx-auto max-w-3xl bg-white px-6 py-6 text-neutral-900 shadow-sm ring-1 ring-neutral-200 print:max-w-none print:px-0 print:py-0 print:shadow-none print:ring-0"
    >
      {blocos.map((b) => {
        const alerta = ehSecaoDeAlerta(b.titulo || '')
        return (
          <section key={b.conteudo_id + b.bloco} className="mb-4 break-inside-avoid">
            {b.bloco !== 'capa' && (
              <h3
                className={
                  'mb-1 border-b pb-1 text-[13px] font-bold uppercase tracking-wide ' +
                  (alerta
                    ? 'border-emerald-300 text-emerald-800'
                    : 'border-neutral-300 text-neutral-700')
                }
              >
                {b.titulo}
              </h3>
            )}
            {b.bloco === 'proximos_passos' ? (
              // A tabela de amostras entra NO LUGAR do marcador {{amostras_aprovadas}} —
              // antes ela caía depois da assinatura e o marcador ficava visível no texto
              // (achado do champion, 30/10, com imagem).
              <div className="space-y-1">
                {segmentos(b.corpo).map((seg, i) =>
                  seg.tipo === 'amostras' ? (
                    <TabelaAmostras key={'am' + i} amostras={amostras} edicao={amostrasEditaveis} />
                  ) : (
                    <CorpoDoBloco key={'tx' + i} corpo={seg.texto} />
                  ),
                )}
              </div>
            ) : (
              <>
                <CorpoDoBloco corpo={b.corpo} />
                {b.bloco === 'investimento' && tabelaProdutos}
              </>
            )}
          </section>
        )
      })}

      <section className="mt-4 border-t border-neutral-300 pt-3">
        <h3 className="mb-1 text-[13px] font-bold uppercase tracking-wide text-emerald-800">
          Condições de pagamento
        </h3>
        <p className="text-[13px] text-neutral-800">
          {cond.descricao ||
            `${cond.aceite_pct}% no aceite da proposta e ${cond.termino_pct}% no término da produção.`}
        </p>
        {cond.credito > 0 && (
          <p className="text-[13px] text-neutral-800">
            Crédito a ser abatido no pagamento final: <strong>{fmtBRL(cond.credito)}</strong>
          </p>
        )}
        <ul className="mt-1 space-y-0.5 text-[13px] text-neutral-800">
          <li>
            Sinal no aceite: <strong>{fmtBRL(cond.sinal_valor)}</strong>
          </li>
          <li>
            Saldo no término da produção, antes da saída das mercadorias:{' '}
            <strong>{fmtBRL(cond.saldo_valor)}</strong>
          </li>
        </ul>
      </section>

      <p className="mt-4 text-[11px] text-neutral-500">
        Proposta {proposta.proposta_id} · versão {proposta.versao} · emitida em{' '}
        {fmtData(proposta.data_proposta)} · válida até {fmtData(proposta.validade_ate)} (
        {proposta.validade_dias} dias)
      </p>
    </div>
  )
}
