# Doc Citável RAG

Perguntas sobre documentos públicos em português, com trechos citados por página. A busca combina texto completo e similaridade vetorial. Quando a evidência fica abaixo do limiar, a API retorna uma recusa.

## Interface

Captura da build de produção (`next start`): citação 1 aberta no leitor da fonte, com o trecho destacado.

![Citação aberta no leitor da fonte](docs/screenshot-release.png)

## Rodar localmente

Use Node.js e PostgreSQL com a extensão `vector` (pgvector). Crie um banco, copie `.env.example` para `.env` e ajuste `DATABASE_URL`.

```sh
npm ci
npm run db:migrate
npm run ingest
npm run dev
```

A primeira ingestão baixa o modelo multilíngue de embeddings. O modo extrativo usa o modelo local e funciona sem chave de LLM. As fontes do corpus estão em [data/sources.json](data/sources.json).

## Verificações

```sh
npm run lint
npm run typecheck
npm test
npm run eval
npm run build
```

A avaliação usa o banco com o corpus indexado. Sete perguntas verificam a presença do documento e da página esperados entre as citações, e três verificam a recusa.

Consulte o [contrato da API](docs/api.md).

## Limites de consulta

Por padrao, cada processo usa um limite compartilhado para perguntas e outro para leitura. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Real-IP` e o servidor de aplicacao aceitar trafego apenas desse proxy. Em um deploy com varias instancias, aplique tambem o limite na camada de entrada.
