# Avaliação aberta: citar a norma certa

Conjunto versionado para medir se o sistema devolve o trecho certo de um regulamento e se recusa o que não está nele.

- **Corpus:** Regulamento da Organização Didático-Pedagógica dos Cursos de Graduação do IFB (`data/ifb-odp-graduacao.pdf`, fonte em `data/sources.json`, 34 páginas, Art. 1º a 105).
- **Perguntas:** [`perguntas.jsonl`](perguntas.jsonl), 59 linhas, uma pergunta por linha.
  - `q01`–`q49`: perguntas com resposta no regulamento.
  - `r01`–`r10`: perguntas de aluno sem resposta nos três documentos indexados (mensalidade, auxílio, estágio, vestibular, salário…). A resposta correta é recusar.
- **Divisão:** cada pergunta tem `split`: `dev` (15, usadas para ajustar limiar e recusa) ou `teste` (44, só medidas). O número a citar é o do teste; `npm run eval -- --split=dev` roda só as de desenvolvimento.
- **Resultados:** [`resultados.md`](resultados.md), com data e commit do código medido.

## Formato

```json
{"id":"q22","pergunta":"Em quantos dias úteis tenho que escolher uma das duas vagas…","documento":"ifb-odp-graduacao","gabarito":{"artigo":22,"paragrafo":"1","inciso":null,"paginas":[11]},"split":"teste"}
{"id":"r03","pergunta":"Quantas horas de estágio preciso cumprir no curso de Sistemas para Internet?","documento":null,"gabarito":null,"recusa":true,"split":"dev"}
```

`paginas` são índices do PDF (1 = primeira página do arquivo), não a numeração impressa. Mais de uma página quando o trecho que responde atravessa a virada. `paragrafo` pode ser `"único"`; `inciso: "I-IX"` indica o intervalo de incisos do caput.

## Quem escreveu e como foi conferido

As perguntas e o gabarito foram escritos por um agente de IA (Engenheiro Backend & IA do time de projetos do Felipe) lendo o texto extraído do PDF inteiro, em 28/11/2026. As perguntas imitam dúvidas de aluno, não copiam o texto da norma. **Ainda não houve revisão por uma pessoa**; os erros que sobrarem entram como correção neste arquivo.

Conferência automática: `npm run normas:cobertura` localiza cada artigo, parágrafo e inciso do gabarito no texto hierárquico do PDF e checa que a página declarada está no intervalo que o artigo ocupa (49/49 hoje). Isso pega artigo digitado errado e página errada, mas não garante que a pergunta seja boa.

## Como pontua

Para cada pergunta com gabarito, o script pede os 5 melhores trechos a cada modo de busca (`mode`: só vetor, só `tsvector` ou híbrido RRF) e mede:

| Métrica | Acerta quando |
| --- | --- |
| recall@k (k = 1, 3, 5) | algum dos k primeiros trechos é do documento certo **e** está numa das `paginas` do gabarito |
| citou a página certa | o sistema respondeu (passou pelo limiar de evidência) e alguma citação final aponta para uma das `paginas` |
| citou o artigo / a subunidade certa | só na variante por artigo: a citação traz o rótulo (ex.: Art. 22, §2º, II) e ele é o do gabarito (ou está dentro dele); a citação é conferida por código contra a árvore do artigo |
| respondeu quando havia resposta | o sistema não recusou |
| recusa correta | nas perguntas `r*`, o sistema recusou (`grounded = false`) |

Os trechos são devolvidos já ordenados; o ranking considera os três PDFs de exemplo juntos, então um trecho de outro documento no topo conta como erro. A resposta é a extrativa, sem LLM, para a medida ser determinística e sem custo. A quarta variante, "híbrido + chunk por artigo", usa o chunking que vale em cada documento (artigo no regulamento do IFB) e é a que a API usa; as três primeiras fixam o chunking por página.

## Rodar

```bash
npm run download && npm run ingest   # corpus no Postgres (ver README principal)
npm run eval                         # imprime a tabela e grava eval/resultados.md
npm run eval -- --dry                # só imprime
npm run eval -- --split=dev          # só as perguntas de desenvolvimento (não grava)
npm run eval -- "pergunta livre"     # candidatos de cada modo para uma pergunta
npm run normas:cobertura             # parser hierárquico + conferência do gabarito
```

## Contaminação do conjunto de teste e holdout

O conjunto `teste` **está contaminado**: seus erros foram vistos antes de duas decisões estruturais (trecho de no máximo 700 caracteres, porque o embedding só lê ~128 tokens, e a exclusão do preâmbulo do índice). O limiar `STRONG_COSINE_ARTIGO` (0,65) foi ajustado depois, olhando só as 15 perguntas `dev`, e o teste foi rodado uma única vez com ele (resultado em [`resultados.md`](resultados.md)). Mesmo assim, o número do teste é otimista e não é uma estimativa limpa de generalização. O 0,65 também fica a 0,013 de distância do cosseno de r03 (0,637): é um ajuste fino a uma pergunta, não uma margem folgada.

Para uma medida limpa existe [`perguntas-holdout.jsonl`](perguntas-holdout.jsonl). Formato: o mesmo de `perguntas.jsonl`, uma linha por pergunta, com `"split":"holdout"`, ids `h01`, `h02`… e gabarito (`artigo`, `paragrafo`, `inciso`, `paginas`) conferido com `npm run normas:cobertura`.

```json
{"id":"h01","pergunta":"…","documento":"ifb-odp-graduacao","gabarito":{"artigo":0,"paragrafo":null,"inciso":null,"paginas":[1]},"split":"holdout"}
```

16 perguntas (28/11/2026): 12 com gabarito, escritas lendo o texto extraído do PDF do regulamento (artigos sem pergunta em `perguntas.jsonl`), sem rodar a busca nem olhar nenhuma saída do sistema antes de fechar o gabarito; e 4 de recusa, duas delas adversariais de propósito (vocabulário parecido com um artigo real, para testar o limiar). O gabarito foi congelado (commit `8fc1cbb`) só depois de conferido contra o parser (`locate`), antes da primeira execução. Resultado e limites em [`resultados.md`](resultados.md#holdout-medição-independente).

Execute `npm run eval -- --split=holdout` para repetir. O comando publica só as métricas agregadas e falha se o conjunto estiver vazio. Para repetir a regressão histórica sem exibir o gabarito, execute `npm run eval -- --split=teste --resumo`.

## Limites

- 49 perguntas dão margem de erro grande: um acerto vale ~2 pontos percentuais. Compare modos entre si, não decimais.
- Um documento no gabarito. O segundo PDF (IFCE) só mede a cobertura do parser, não a recuperação.
- O gabarito não teve revisão humana. O limiar e a divisão do chunking (700 caracteres, preâmbulo fora) foram escolhidos depois de ver erros também do teste, então o teste não é totalmente intocado.
- As perguntas fora do documento são fáceis de reconhecer como fora do tema; não há ainda casos adversariais (pergunta quase dentro do assunto).
