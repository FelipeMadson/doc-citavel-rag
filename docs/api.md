# API

Todas as respostas são JSON. A numeração de páginas começa em 1 e segue a ordem física do PDF.

| Método e rota | Resposta de sucesso |
| --- | --- |
| `POST /api/ask` | `{ answer, citations, grounded }` |
| `GET /api/documents` | `{ documents: [{ id, title, sourceUrl, pageCount }] }` |
| `GET /api/documents/{id}/pages/{page}` | `{ docId, docTitle, page, pageCount, text }` |

## Perguntar

Envie `{"question":"O que é controladoria conjunta?"}` com `Content-Type: application/json`. A pergunta deve ter entre 3 e 500 caracteres após remover espaços nas pontas. O corpo tem limite de 4 KiB.

Cada citação inclui `docId`, `docTitle`, `page`, `snippet` e `score`. O score é a similaridade de cosseno arredondada. A interface pode consultar a rota de página pelo identificador e número da citação. O trecho pode ter espaços normalizados ou terminar em reticências.

Quando falta evidência, o status é 200 e o corpo é `{"answer":"Não encontrei isso nos documentos","citations":[],"grounded":false}`.

## Erros

O corpo tem formato `{ error: { code, message } }`. A API retorna 400 para entrada inválida, 404 para página ausente, 413 para corpo acima do limite, 415 para `Content-Type` diferente de `application/json` em `POST /api/ask`, 429 para limite por IP (com `Retry-After`) e 500 para falha interna.
