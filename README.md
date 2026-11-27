# Doc Citável RAG

Responde a perguntas sobre LGPD e regras acadêmicas do IFB com citações por página. Quando a busca encontra pouca evidência, a aplicação retorna uma recusa.

**Stack** · Next.js, TypeScript, PostgreSQL com pgvector e embeddings locais com `Xenova/paraphrase-multilingual-MiniLM-L12-v2`. A busca combina texto completo em português e similaridade vetorial.

## Experimente

- Qual é o papel do encarregado pelo tratamento de dados? Consulte o guia da ANPD.
- Como funciona a reabertura de matrícula? Consulte o regulamento do IFB.
- Qual é a capital da França? A aplicação indica que a resposta não está nos documentos.

## Interface

Capturas da build de produção (`next start`) com o banco real, para a pergunta "O que faz o encarregado na LGPD?": citação 1 aberta no leitor, com o trecho destacado (desktop e gaveta mobile).

![Citação aberta no leitor da fonte](docs/screenshot-release.png)

<img src="docs/screenshot-mobile.png" alt="Gaveta de leitura no celular, com o trecho destacado" width="320">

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

Por padrão, cada processo usa um limite compartilhado para perguntas e outro para leitura. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Real-IP` e o servidor de aplicação aceitar tráfego apenas desse proxy. Em um deploy com várias instâncias, aplique também o limite na camada de entrada.
