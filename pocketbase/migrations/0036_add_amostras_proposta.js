/// <reference path="../pb_data/types.d.ts" />
// T-F3-003 (correção autorizada pelo champion 30/10/2026) — AMOSTRAS APROVADAS na proposta.
//
// Por que este campo existe: indicar QUAIS amostras o cliente aprovou é condição da proposta
// ser aceita pela Florus. Não é logística de amostra (fase posterior): é CONTEÚDO do documento.
// A proposta precisa trazer a tabela ID · descrição · lote · validade e o cliente indica nela
// o que aprovou, antes de assinar.
//
// `amostras` guarda a lista CONGELADA junto com a proposta (snapshot):
//   [{ produto_id, descricao, lote, validade, aprovada }]
// O vendedor registra as amostras enviadas; o cliente confirma no retorno assinado.
// Proposta sem amostra registrada nasce com pendência BLOQUEANTE nomeada — não envia.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('propostas')
    if (!col.fields.getByName('amostras')) {
      col.fields.add(new JSONField({ name: 'amostras', maxSize: 0 }))
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('propostas')
    const campo = col.fields.getByName('amostras')
    if (campo) col.fields.removeById(campo.id)
    app.save(col)
  },
)
