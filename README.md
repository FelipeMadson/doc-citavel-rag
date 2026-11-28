# Doc Citável RAG

Responde a perguntas sobre LGPD e regras acadêmicas do IFB com citações por página. Quando a busca encontra pouca evidência, a aplicação retorna uma recusa.

- **Busca híbrida:** texto completo (`tsvector`) em português e similaridade vetorial (pgvector, índice HNSW), combinados por Reciprocal Rank Fusion (RRF).
- **Recusa sem evidência:** quando o melhor trecho não passa do limiar de relevância, a resposta vem com `grounded=false` e sem citações inventadas.
- **Funciona sem chave:** o modo extrativo usa embeddings locais; OpenAI e Anthropic são opcionais, com fallback para o modo extrativo.

![Demonstração da consulta, abertura de uma citação e destaque do trecho no leitor](docs/demo.gif)

**Stack** · Next.js, TypeScript, PostgreSQL com pgvector e embeddings locais com `Xenova/paraphrase-multilingual-MiniLM-L12-v2`. A busca combina texto completo em português e similaridade vetorial.

## Experimente

- Qual é o papel do encarregado pelo tratamento de dados? Consulte o guia da ANPD.
- Como funciona a reabertura de matrícula? Consulte o regulamento do IFB.
- Qual é a capital da França? A aplicação indica que a resposta não está nos documentos.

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
| `npm test` | testes unitários e de rota (Vitest) | 38 testes, 4 arquivos |
| `npm run build` | build de produção do Next.js | compila |
| `npm run eval` | 10 perguntas contra o banco indexado: 7 conferem documento e página citados, 3 conferem a recusa | 10/10 |

Executado em clone limpo, com Postgres real. A avaliação exige o banco com o corpus indexado (`npm run ingest`).

Consulte o [contrato da API](docs/api.md).

## Limites de consulta

Por padrão, cada processo usa um limite compartilhado para perguntas e outro para leitura. Com `TRUST_PROXY=false` (padrão), todos os clientes compartilham a mesma cota. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Forwarded-For` (o primeiro IP é usado) ou `X-Real-IP` e o servidor de aplicação aceitar tráfego apenas desse proxy. Em um deploy com várias instâncias, aplique também o limite na camada de entrada.

<details>
<summary>Versão anterior da interface</summary>

[Desktop](docs/antes-desktop.png) · [Celular](docs/antes-mobile.png) · [Tela inicial no celular (atual)](docs/inicio-mobile.png)

</details>
