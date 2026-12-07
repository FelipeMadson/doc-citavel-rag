# API

Todas as respostas são JSON. A numeração de páginas começa em 1 e segue a ordem física do PDF.

| Método e rota | Resposta de sucesso |
| --- | --- |
| `POST /api/ask` | `{ answer, citations, grounded, mode }` (`mode`: `"extractive"` ou `"llm"`) |
| `POST /api/documents` | `201 { id, title, pageCount, chunkCount }` |
| `GET /api/documents?collection=exemplos\|minha` | `{ documents: [{ id, title, sourceUrl, pageCount, chunkCount, expiresAt }] }` |
| `DELETE /api/documents/{id}` | `204` sem corpo |
| `GET /api/documents/{id}/pages/{page}` | `{ docId, docTitle, page, pageCount, text }` |
| `GET /api/documents/{id}/articles/{artigo}` | `{ docId, docTitle, artigo, label, path, page, pageEnd, node }` |

## Coleções e sessão

- `exemplos`: os PDFs públicos do corpus. Somente leitura, visível a todos. É o padrão de `collection`.
- `minha`: documentos enviados pelo visitante. Ficam ligados ao cookie `docrag_session` (`httpOnly`, `SameSite=Lax`, `Secure` em produção, 24 h), criado no primeiro upload. O token tem 32 bytes aleatórios e o banco guarda só o sha256. Sem cookie, `minha` é vazia. Em teste por http (curl em localhost), use `COOKIE_SECURE=false`.
- Documento de outra sessão responde 404 (leitura de página e exclusão) e nunca aparece em listagem ou busca. `sourceUrl` é `null` nos documentos enviados e `expiresAt` é `null` nos exemplos.

## Enviar um PDF

`POST /api/documents` com `multipart/form-data`: campo `file` (obrigatório) e `title` (opcional, até 120 caracteres; padrão: nome do arquivo). A ingestão é síncrona (extração, chunking, embeddings e índice textual) e a resposta só vem ao final. Um PDF de 140 páginas leva de 10 a 16 s com a máquina livre e de 1 a 2 min sob carga (o tempo vem dos embeddings).

| Limite | Valor |
| --- | --- |
| Arquivo | até 10 MB, deve começar com `%PDF-` |
| Páginas | até 150 |
| Trechos gerados | até 2000 |
| Documentos por sessão | 3 (vencidos não contam) |
| Uploads por IP | 5 por hora, janela em memória |

| Status | Quando |
| --- | --- |
| 201 | Documento indexado |
| 400 | Sem o campo `file`, arquivo vazio, multipart inválido ou `title` que não é texto |
| 413 | Arquivo maior que 10 MB |
| 415 | Não é multipart, ou o arquivo não começa com `%PDF-` |
| 422 | PDF corrompido ou protegido por senha, mais de 150 páginas, sem texto extraível (escaneado), mais de 1,5 milhão de caracteres, leitura acima de 15 s ou mais de 2000 trechos (recusado antes de gerar embeddings) |
| 403 | `Origin` ou `Sec-Fetch-Site` de outra origem (`forbidden`); chamadas sem esses cabeçalhos, como curl, passam |
| 429 | Mais de 5 uploads por hora por IP ou mais de `UPLOAD_GLOBAL_PER_HOUR` (padrão 60) no total (`rate_limited`, com `Retry-After`) ou 3 documentos na sessão (`quota_exceeded`) |

## Expiração

Documentos privados expiram 24 h após o envio (`expires_at`). Os vencidos deixam de aparecer em listagem, leitura e busca imediatamente; a remoção física acontece a cada upload e por `npm run cleanup` (agende no cron/Task Scheduler).

## Perguntar

Envie `{"question":"O que é controladoria conjunta?","collection":"exemplos"}` (`collection` é `exemplos` ou `minha`; padrão `exemplos`) com `Content-Type: application/json`. A pergunta deve ter entre 3 e 500 caracteres após remover espaços nas pontas. O corpo tem limite de 4 KiB.

Envie também `docId` para restringir a busca a um documento da coleção. Um identificador inexistente, vencido ou pertencente a outra sessão produz recusa sem citações. O campo é opcional. Quando presente, a seleção de subunidades usa palavras inteiras e flexões de singular e plural, priorizando termos mais específicos em caso de empate.

Cada citação inclui `docId`, `docTitle`, `page`, `snippet` e `score`. O score é a similaridade de cosseno arredondada. A interface pode consultar a rota de página pelo identificador e número da citação. O trecho pode ter espaços normalizados ou terminar em reticências.

Nas citações por artigo (além de `artigo`, `label` e `path`), o campo opcional `destaque: { inicio, fim }` marca, em caracteres do próprio `snippet` (`fim` exclusivo, comprimento em unidades UTF-16 como `String.slice`), a oração que mais sustenta a resposta. A heurística é determinística: divide o `snippet` em orações (vírgula, ponto e vírgula, dois-pontos e ponto), conta os termos distintos da pergunta que aparecem como palavra inteira em cada uma e escolhe a maior contagem. O campo é omitido quando nenhum termo casa, quando há empate no topo, quando a oração é o trecho inteiro e nas citações por página. Não usa o cosseno, que é igual para todas as orações do mesmo trecho.

Quando falta evidência, o status é 200 e o corpo é `{"answer":"Não encontrei isso nos documentos","citations":[],"grounded":false,"mode":"extractive"}`.

## Ler um artigo

`GET /api/documents/{id}/articles/{artigo}` devolve, numa única requisição, o artigo inteiro de um documento indexado por artigo. `node` é a árvore (`kind`, `label`, `text`, `pageStart`, `pageEnd`, `children`, `flags`) com caput, parágrafos, incisos e alíneas, remontada a partir dos trechos gravados na indexação (um artigo longo vira vários trechos). `page` e `pageEnd` são as páginas em que ele começa e termina; `path` é o caminho Capítulo › Seção (ou `null`). O mesmo escopo da rota de página vale aqui: `exemplos` é público, `minha` só para a sessão dona e antes de `expires_at`. `artigo` é um inteiro de 1 a 10000 (400 se inválido). Responde 404 para documento ou artigo inexistente, de outra sessão, vencido ou indexado por página (sem estrutura de artigos).

## Erros

O corpo tem formato `{ error: { code, message } }`. A API retorna 400 para entrada inválida, 403 para `POST`/`DELETE` de outra origem (`forbidden`), 404 para página ou documento ausente ou de outra sessão, 413 para corpo acima do limite, 415 para `Content-Type` incorreto (JSON em `/api/ask`, multipart em `/api/documents`), 422 para PDF que não pode ser indexado, 429 para limite por IP (com `Retry-After`) e 500 para falha interna.

## Proxy e IP do cliente

Com `TRUST_PROXY=true`, o IP do limite vem de `X-Forwarded-For` lido da direita, pulando `TRUSTED_PROXY_HOPS` proxies confiáveis (padrão 1). O início da lista é controlado pelo cliente e nunca é usado, e `X-Real-IP` é ignorado. Com `TRUST_PROXY=vercel`, o IP vem de `x-vercel-forwarded-for`, definido pela própria Vercel (use só quando o app roda atrás dela).

## Quando a API recusa

Uma pergunta com termo de conteúdo que não existe em nenhum trecho da coleção (ex.: "futebol" num manual acadêmico) retorna `grounded: false`. Trecho aceito só por evidência lexical (cosseno de 0,1 a 0,35) precisa cobrir todos os termos da pergunta no texto ou no título da seção.
