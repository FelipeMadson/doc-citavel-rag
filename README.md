# Doc Citável RAG

**Pergunte ao regulamento da sua instituição.** Envie o PDF de regras da sua escola, empresa ou órgão e faça perguntas em linguagem natural; cada resposta traz a página citada e abre o trecho no contexto. Quando não há evidência no documento, a aplicação recusa em vez de inventar.

- **Seu PDF, sem cadastro:** o upload cria uma coleção privada ligada ao seu navegador (cookie `httpOnly`). Ninguém mais lê, busca ou apaga o que você enviou, e tudo expira em 24 horas.
- **Exemplos prontos:** a coleção pública traz os guias da ANPD (LGPD) e o regulamento da organização didática do IFB, para testar sem enviar nada.
- **Busca híbrida:** texto completo (`tsvector`) em português e similaridade vetorial (pgvector, índice HNSW), combinados por Reciprocal Rank Fusion (RRF).
- **Recusa sem evidência:** quando o melhor trecho não passa do limiar de relevância, a resposta vem com `grounded=false` e sem citações inventadas.
- **Funciona sem chave:** o modo extrativo usa embeddings locais; OpenAI e Anthropic são opcionais, com fallback para o modo extrativo.

![Demonstração da consulta, abertura de uma citação e destaque do trecho no leitor](docs/demo.gif)

**Stack** · Next.js, TypeScript, PostgreSQL com pgvector e embeddings locais com `Xenova/paraphrase-multilingual-MiniLM-L12-v2`. A busca combina texto completo em português e similaridade vetorial.

## Experimente

- Qual é o papel do encarregado pelo tratamento de dados? Consulte o guia da ANPD.
- Como funciona a reabertura de matrícula? Consulte o regulamento do IFB.
- Qual é a capital da França? A aplicação indica que a resposta não está nos documentos.

## Envie o PDF da sua instituição

```sh
curl -c cookies.txt -F "file=@regulamento.pdf" -F "title=Regulamento da minha escola" http://localhost:3000/api/documents
# 201 {"id":"u-…","title":"…","pageCount":145,"chunkCount":417}

curl -b cookies.txt -H "content-type: application/json"   -d '{"question":"Qual o prazo para trancar a matrícula?","collection":"minha"}' http://localhost:3000/api/ask
```

| Limite | Valor |
| --- | --- |
| Tamanho do arquivo | 10 MB, começando com `%PDF-` |
| Páginas | até 150 |
| Documentos por sessão | 3 |
| Uploads por IP | 5 por hora (`UPLOAD_RATE_LIMIT_MAX`) |
| Validade | 24 h; vencidos somem das consultas e são removidos a cada upload ou por `npm run cleanup` |

Só PDFs com texto selecionável funcionam: arquivos escaneados (só imagem) recebem 422. A ingestão é síncrona; um PDF de 145 páginas e 4 MB levou cerca de 12 s na máquina de desenvolvimento, com o modelo de embeddings ainda frio. O cookie `docrag_session` guarda um token aleatório de 32 bytes; o banco guarda só o sha256. Detalhes em [docs/api.md](docs/api.md).

![Envio do PDF da própria instituição e consulta sobre ele](docs/upload.png)

## Interface

A tela inicial reúne a pergunta, três exemplos e os PDFs indexados.

![Tela inicial com a consulta e o catálogo de fontes](docs/inicio-desktop.png)

No modo extrativo, os trechos vêm com marcadores numerados. Na consulta “O que faz o encarregado na LGPD?”, o marcador [1] abre a página 23 de 26 e destaca a passagem no contexto.

![Trechos encontrados e leitor da fonte com a página 23 destacada](docs/screenshot-release.png)

<img src="docs/screenshot-mobile.png" alt="Gaveta de leitura no celular, com o trecho citado destacado" width="320">

Capturas da aplicação local com o banco real.

## Rodar localmente

Use Node.js 20+ e PostgreSQL com a extensão `vector` (pgvector). Sem Postgres local, suba um com Docker (porta 5433, banco `docrag`, igual ao `.env.example`):

```sh
docker run -d --name docrag-pg -p 5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=docrag pgvector/pgvector:pg16
cp .env.example .env
```

```sh
npm ci
npm run db:migrate
npm run download
npm run ingest
npm run dev
```

A primeira ingestão baixa o modelo multilíngue de embeddings. O modo extrativo usa o modelo local e funciona sem chave de LLM. Os PDFs não ficam no repositório: `npm run download` baixa cada um do site oficial (ANPD e IFB) e confere o sha256 registrado em [data/sources.json](data/sources.json).

`LLM_PROVIDER` escolhe quem redige a resposta: `extractive` (padrão, sem chave), `openai` ou `anthropic`.
Com `openai`/`anthropic`, defina a chave correspondente no `.env`; se a chamada falhar, a aplicação volta ao modo extrativo.

## Verificações

| Comando | O que cobre | Resultado |
| --- | --- | --- |
| `npm run lint` | ESLint em todo o projeto | sem erros |
| `npm run typecheck` | TypeScript estrito (gera os tipos do Next antes) | sem erros |
| `npm test` | testes unitários, de rota e de upload com Postgres real: validação, limites, isolamento entre sessões e expiração (Vitest) | 56 testes, 5 arquivos |
| `npm run build` | build de produção do Next.js | compila |
| `npm run eval` | 10 perguntas contra o banco indexado: 7 conferem documento e página citados, 3 conferem a recusa | 10/10 |
| `EVAL_LOCAL_FILE=… npm run eval:local` | Avalia um PDF seu, que não vai para o repositório: o JSON `{pdf, questions:[{question, pages}]}` (`pages: null` espera recusa) fica fora do versionamento (`eval-local*.json`, `*.local.json`) | todas corretas |

Executado em clone limpo, com Postgres real. A avaliação exige o banco com o corpus indexado (`npm run ingest`) e roda sobre a coleção `exemplos`. Os testes de upload usam o Postgres do `.env` e são ignorados se ele não estiver acessível.

Consultas curtas ("margens") não dependem só da similaridade semântica: trecho cujo título de seção traz um termo da pergunta, ou que contém todos os termos dela, é aceito com cosseno baixo (piso 0,1); sumários e títulos soltos nunca são evidência.

Consulte o [contrato da API](docs/api.md).

## Limites de consulta

Por padrão, cada processo usa um limite compartilhado para perguntas e outro para leitura. Com `TRUST_PROXY=false` (padrão), todos os clientes compartilham a mesma cota. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Forwarded-For` (o primeiro IP é usado) ou `X-Real-IP` e o servidor de aplicação aceitar tráfego apenas desse proxy. Em um deploy com várias instâncias, aplique também o limite na camada de entrada.

<details>
<summary>Versão anterior da interface</summary>

[Desktop](docs/antes-desktop.png) · [Celular](docs/antes-mobile.png) · [Tela inicial no celular (atual)](docs/inicio-mobile.png)

</details>
