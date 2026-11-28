# Avaliação aberta: citar a norma certa

Conjunto versionado para medir se o sistema devolve o trecho certo de um regulamento e se recusa o que não está nele.

- **Corpus:** Regulamento da Organização Didático-Pedagógica dos Cursos de Graduação do IFB (`data/ifb-odp-graduacao.pdf`, fonte em `data/sources.json`, 34 páginas, Art. 1º a 105).
- **Perguntas:** [`perguntas.jsonl`](perguntas.jsonl), 59 linhas, uma pergunta por linha.
  - `q01`–`q49`: perguntas com resposta no regulamento.
  - `r01`–`r10`: perguntas de aluno sem resposta nos três documentos indexados (mensalidade, auxílio, estágio, vestibular, salário…). A resposta correta é recusar.
- **Resultados:** [`resultados.md`](resultados.md), com data e commit do código medido.

## Formato

```json
{"id":"q22","pergunta":"Em quantos dias úteis tenho que escolher uma das duas vagas…","documento":"ifb-odp-graduacao","gabarito":{"artigo":22,"paragrafo":"1","inciso":null,"paginas":[11]}}
{"id":"r03","pergunta":"Quantas horas de estágio preciso cumprir no curso de Sistemas para Internet?","documento":null,"gabarito":null,"recusa":true}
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
| respondeu quando havia resposta | o sistema não recusou |
| recusa correta | nas perguntas `r*`, o sistema recusou (`grounded = false`) |

Os trechos são devolvidos já ordenados; o ranking considera os três PDFs de exemplo juntos, então um trecho de outro documento no topo conta como erro. A resposta é a extrativa, sem LLM, para a medida ser determinística e sem custo. Pontuação é por página, não por artigo: a citação por artigo está em construção (`src/lib/normas/`).

## Rodar

```bash
npm run download && npm run ingest   # corpus no Postgres (ver README principal)
npm run eval                         # imprime a tabela e grava eval/resultados.md
npm run eval -- --dry                # só imprime
npm run eval -- "pergunta livre"     # candidatos de cada modo para uma pergunta
npm run normas:cobertura             # parser hierárquico + conferência do gabarito
```

## Limites

- 49 perguntas dão margem de erro grande: um acerto vale ~2 pontos percentuais. Compare modos entre si, não decimais.
- Um documento só. O gabarito não mede generalização para outras normas.
- As perguntas fora do documento são fáceis de reconhecer como fora do tema; não há ainda casos adversariais (pergunta quase dentro do assunto).
