# Doc Citável RAG

Demo ao vivo: https://doc-citavel-rag.vercel.app/

![Consulta ao regulamento do IFB, leitura do artigo e recusa por falta de fundamento](docs/demo.gif)

**Seleciono o PDF do regulamento** da minha escola, empresa ou órgão e faço a pergunta em linguagem natural. A resposta abre o artigo grifado na página certa, e eu confiro a fonte antes de confiar nela: quando não há evidência no documento, a aplicação recusa em vez de inventar.

- **Seu PDF, sem cadastro:** o upload cria uma coleção privada ligada ao seu navegador (cookie `httpOnly`). Ninguém mais lê, busca ou apaga o que você enviou, e tudo expira em 24 horas.
- **Exemplos prontos:** a coleção pública traz os guias da ANPD (LGPD) e o regulamento da organização didática do IFB, para testar sem enviar nada.
- **Busca híbrida:** texto completo (`tsvector`) em português e similaridade vetorial (pgvector, índice HNSW), combinados por Reciprocal Rank Fusion (RRF).
- **Recusa sem evidência:** quando o melhor trecho não passa do limiar de relevância, a resposta vem com `grounded=false` e sem citações inventadas.
- **Funciona sem chave:** o modo extrativo usa embeddings locais; OpenAI e Anthropic são opcionais, com fallback para o modo extrativo.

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
| Trechos gerados | até 2000 (recusado antes de gerar embeddings) |
| Texto extraído | até 1,5 milhão de caracteres |
| Documentos por sessão | 3 |
| Uploads por IP | 5 por hora (`UPLOAD_RATE_LIMIT_MAX`) |
| Uploads no total | 60 por hora, somando todos os clientes (`UPLOAD_GLOBAL_PER_HOUR`) |
| Validade | 24 h; vencidos somem das consultas e são removidos a cada upload ou por `npm run cleanup` |

Só PDFs com texto selecionável funcionam: arquivos escaneados (só imagem) recebem 422. A ingestão é síncrona e o tempo vem quase todo dos embeddings, que usam a CPU: um PDF de 140 páginas (cerca de 560 trechos) levou de 10 a 16 s com a máquina livre, e de 1 a 2 min quando ela estava ocupada. A interface avisa "de 15 s a 2 min". O cookie `docrag_session` guarda um token aleatório de 32 bytes; o banco guarda só o sha256. Detalhes em [docs/api.md](docs/api.md).

![Área para envio de um PDF](docs/upload.png)

## Interface

Na tela inicial, escolho entre os PDFs já indexados ou envio o meu; a pergunta e três exemplos ficam logo abaixo do catálogo.

![Tela inicial com a consulta e o catálogo de fontes](docs/inicio-desktop.png)

<img src="docs/inicio-mobile.png" alt="Tela inicial da consulta no celular" width="320">

Pergunto sobre dias letivos e a citação abre o Art. 17 do regulamento de graduação do IFB com o caput grifado, os parágrafos e a remissão à LDB. O leitor também leva à página 9 do PDF oficial, para eu conferir a fonte. Para documentos sem estrutura de artigos, a interface mostra a página citada.

![Resposta com artigo grifado, remissões e link para o PDF](docs/screenshot-release.png)

<img src="docs/screenshot-mobile.png" alt="Resposta e artigo citado no celular" width="320">

![Consulta fora do escopo do acervo](docs/recusa-desktop.png)

<img src="docs/recusa-mobile.png" alt="Recusa fora do escopo do acervo no celular" width="320">

Capturas da aplicação local com o banco real.

## Rodar localmente

Use Node.js e PostgreSQL com a extensão `vector` (pgvector). Sem Postgres local, suba um com Docker (porta 5433, banco `docrag`, igual ao `.env.example`):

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
| `npm test` | testes unitários, de rota e de upload com Postgres real: validação, limites, isolamento entre sessões e expiração (Vitest) | 121 testes passaram com PostgreSQL local e 1 foi pulado; em checkout limpo sem banco, 119 passaram e 3 foram pulados; `npm run test:coverage` mede a cobertura de `src/lib` |
| `npm run build` | build de produção do Next.js | compila |
| `npm run eval` | Linha de base aberta: 49 perguntas de aluno com gabarito (artigo, parágrafo, inciso, página) e 10 fora do documento, comparando só vetor, só tsvector, híbrido RRF e híbrido com chunk por artigo, com separação desenvolvimento/teste e acerto de citação por artigo e subunidade. Grava `eval/resultados.md` | veja [eval/resultados.md](eval/resultados.md) |
| `npm run eval -- --split=holdout` | Medição independente: 16 perguntas novas com gabarito congelado antes de rodar, escritas sem olhar o índice nem saídas do sistema; compara também busca geral x busca restrita a um documento (`docId`) | veja [eval/resultados.md#holdout-medição-independente](eval/resultados.md#holdout-medição-independente) |
| `npm run eval:controle` | Segundo conjunto independente, menor, sobre o Regimento Geral do IFCE: [eval/perguntas-controle.jsonl](eval/perguntas-controle.jsonl), 10 perguntas (7 com gabarito, 3 recusas com vocabulário próximo do documento, como "salário do reitor" e "mensalidade"), conferidas artigo a artigo contra o PDF e congeladas antes de rodar | veja [os resultados do controle IFCE](eval/resultados.md#controle-regimento-geral-do-ifce-corpus-novo) |
| `npm run eval:regression` | As 10 perguntas de regressão do índice de exemplos: 7 conferem documento e página citados, 3 conferem a recusa | 10/10 |
| `npm run normas:cobertura` | Parser hierárquico (Art., §, inciso, alínea) no regulamento do IFB e no Regimento do IFCE (com cabeçalho e rodapé reais): artigos detectados contra o total real e conferência do gabarito | IFB 105/105, IFCE 129/129 |
| `EVAL_LOCAL_FILE=… npm run eval:local` | Avalia um PDF seu, que não vai para o repositório: o JSON `{pdf, questions:[{question, pages}]}` (`pages: null` espera recusa) fica fora do versionamento (`eval-local*.json`, `*.local.json`) | todas corretas |

Executado em clone limpo, com Postgres real. A avaliação exige o banco com o corpus indexado (`npm run ingest`) e roda sobre a coleção `exemplos`. Os testes de upload usam o Postgres do `.env` e são ignorados se ele não estiver acessível.

Consultas curtas ("margens") não dependem só da similaridade semântica: trecho cujo título de seção traz um termo da pergunta, ou que contém todos os termos dela, é aceito com cosseno baixo (piso 0,1); sumários e títulos soltos nunca são evidência.

Pergunta com termo que não aparece em nenhum trecho da coleção (por exemplo, "futebol" num manual acadêmico) é recusada com `grounded=false`. Os documentos enviados expiram em 24 h; `npm run cleanup` remove os vencidos.

Consulte o [contrato da API](docs/api.md).

## Limites de consulta

Por padrão, cada processo usa um limite compartilhado para perguntas e outro para leitura. Com `TRUST_PROXY=false` (padrão), todos os clientes compartilham a mesma cota. Ative `TRUST_PROXY=true` apenas se o proxy de entrada sobrescrever `X-Forwarded-For` e o servidor de aplicação aceitar tráfego apenas desse proxy. O cabeçalho é lido da direita, pulando `TRUSTED_PROXY_HOPS` proxies confiáveis (padrão 1). O início da lista é controlado pelo cliente e nunca é usado, e `X-Real-IP` é ignorado (o cliente pode forjá-lo). Na Vercel, use `TRUST_PROXY=vercel`: o IP vem de `x-vercel-forwarded-for`, cabeçalho definido pela própria plataforma (igual ao `X-Forwarded-For` dela) e validado como IP; só use esse valor quando o app realmente roda atrás da Vercel, pois em outro lugar o cabeçalho seria forjável. Em um deploy com várias instâncias, aplique também o limite na camada de entrada.
