# Doc Citável RAG

Responde a perguntas sobre LGPD e regras acadêmicas do IFB com citações por página. Quando a busca encontra pouca evidência, a aplicação retorna uma recusa.

**Stack** · Next.js, TypeScript, PostgreSQL com pgvector e embeddings locais com `Xenova/paraphrase-multilingual-MiniLM-L12-v2`. A busca combina texto completo em português e similaridade vetorial.

## Experimente

- Qual é o papel do encarregado pelo tratamento de dados? Consulte o guia da ANPD.
- Como funciona a reabertura de matrícula? Consulte o regulamento do IFB.
- Qual é a capital da França? A aplicação indica que a resposta não está nos documentos.

## Interface

A tela inicial reúne a pergunta, três exemplos e os PDFs indexados.

![Tela inicial com a consulta e o catálogo de fontes](docs/inicio-desktop.png)

No modo extrativo, os trechos vêm com marcadores numerados. Na consulta “O que é controladoria conjunta?”, o marcador [1] abre a página 14 de 26 e destaca a passagem no contexto.

![Trechos encontrados e leitor da fonte com a página 23 destacada](docs/screenshot-release.png)

<img src="docs/screenshot-mobile.png" alt="Gaveta de leitura no celular, com o trecho citado destacado" width="320">

Capturas da aplicação local com o banco real. [Tela inicial no celular](docs/inicio-mobile.png) · Versão anterior [desktop](docs/antes-desktop.png) e [celular](docs/antes-mobile.png).

![Demonstração da consulta, abertura de uma citação e destaque do trecho no leitor](docs/demo.gif)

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

Por padrão, cada processo usa um limite compartilhado para perguntas e outro para leitura. Com `TRUST_PROXY=false` (padrão), todos os clientes compartilham a mesma cota. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Forwarded-For` (o primeiro IP é usado) ou `X-Real-IP` e o servidor de aplicação aceitar tráfego apenas desse proxy. Em um deploy com várias instâncias, aplique também o limite na camada de entrada.
