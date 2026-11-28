# Investigação dos erros do holdout

Data: 2026-11-28 · código medido: `b0fc021` (base) · PostgreSQL real, embeddings multilíngues locais, resposta extrativa.

**Status do holdout:** as 16 perguntas de [`perguntas-holdout.jsonl`](perguntas-holdout.jsonl) e as saídas do sistema para elas foram lidas nesta investigação. A partir daqui o holdout é **regressão**, não mais medição independente. Uma verificação independente exige perguntas novas, escritas sem rodar a busca.

Reprodução do diagnóstico por pergunta: `npm run diagnostico -- eval/perguntas-holdout.jsonl` (candidatos com cosseno, posição textual/vetorial e citações finais).

## Linha de base (sem mudança de código)

| Conjunto | artigo certo | subunidade certa | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|
| Holdout | 9/12 | 6/12 | 10/12 | 2/4 |
| Teste (36 + 8) | 26/36 | 19/36 | 30/36 | 8/8 |
| Desenvolvimento (13 + 2) | 8/13 | 6/13 | 12/13 | 2/2 |

## Causas encontradas

**1. Subunidade errada com artigo certo (h01, h02, h05).** A citação cai no caput quando o gabarito está num inciso/parágrafo. `pickUnit` conta quantos termos *brutos* da pergunta aparecem em cada subunidade; palavras onipresentes na norma (“IFB”, “curso”, “graduação”) acumulam acertos no caput, enquanto a busca já descarta esses termos por serem comuns na coleção (`analyzeTerms`). Há duas listas de termos diferentes para a mesma pergunta.

**2. Recusa por veto de termo ausente (h07, h10).** `selectEvidence` recusa quando algum termo da pergunta não existe na coleção, a menos que um dos 2 primeiros artigos tenha cosseno ≥ 0,6. Os “termos ausentes” aqui são verbos e advérbios flexionados (“abrir”, “olhando”, “ouve”, “também”, “terminar”) que o stemmer não une ao substantivo do texto (“abertura”, “término”). Os cossenos do artigo certo foram 0,52 e 0,575.

**3. Artigo certo cortado pelo limite de 3 citações (h12).** O Art. 88 tinha o maior cosseno (0,598) e foi 1º no vetor, mas 20º no textual; a fusão RRF o pôs em 4º (RRF 0,0289 contra 0,0296–0,0308 dos três primeiros, praticamente empate) e `MAX_CITATIONS = 3` o cortou.

**4. Recusas que viraram resposta (h15, h16).** “intercâmbio” e “SISU” existem no regulamento, então nenhum termo some e o veto não atua. O cosseno do melhor artigo (0,43 e 0,63) se sobrepõe ao dos acertos que precisam de resposta (h07 0,52; h10 0,575; h12 0,598). Um limiar que recusasse h16 recusaria h07, h10 e h12. Isso é entailment (o texto cita o assunto mas não traz a informação pedida), não distância; sem LLM/NLI não há regra geral.
Obs.: o texto anterior de `resultados.md` dizia que as recusas erradas eram “bolsa” e “SISU”. Nesta execução, “bolsa permanência” (h13) é recusada e as respondidas indevidamente são h15 (intercâmbio) e h16 (SISU).

## Experimentos (todos medidos em PostgreSQL, três conjuntos)

| Variante | Teste subunidade | Dev subunidade | Holdout subunidade | artigo / resposta / recusa |
|---|---|---|---|---|
| Base | 19/36 | 6/13 | 6/12 | 26/36, 8/13, 9/12 · 30/36, 12/13, 10/12 · 8/8, 2/2, 2/4 |
| V1: `pickUnit` só com os termos discriminativos da busca | **16/36** | 6/13 | 6/12 | iguais à base |
| V2: discriminativos decidem, comuns só desempatam | 19/36 | 6/13 | 7/12 | iguais à base |

V1 piorou o teste (19 → 16): sem os termos comuns, subunidades sem nenhum termo raro empatam em zero e o caput vence. V2 não alterou nada no teste e no desenvolvimento e ganhou 1 pergunta no holdout. Esse ganho de 1/12 vem de uma amostra já lida e não é evidência sólida; conforme o combinado, **o comportamento foi preservado** (V1 e V2 revertidas, nenhum arquivo de `src/` mudou). Não houve regressão de resposta nem de recusa em nenhuma variante.

Não tentei: mexer em `STRONG_COSINE`, `MIN_COSINE` ou no veto (causas 2 e 4), nem aumentar `MAX_CITATIONS` (causa 3). Seriam ajustes ao gabarito lido ou trocas de recusa por resposta sem como medir de forma independente.

## Isolamento funcional

`tests/isolamento.test.ts` (PostgreSQL real, embedding determinístico):
- `POST /api/ask` repassa `docId`: com dois documentos da mesma sessão competindo pelo vocabulário, cada `docId` devolve só citações dele; sem `docId` voltam os dois. `docId` desconhecido, de outra sessão ou sem cookie dá recusa sem citações; `docId` inválido dá 400. O teste falha se a rota deixar de repassar o campo (verificado removendo o repasse).
- Cenário concorrente: 4 sessões enviam 4 PDFs em paralelo e disparam 16 perguntas (4 próprias, 12 cruzadas) em paralelo: 0 citações de documento alheio e as 4 próprias acham o fato do próprio documento.

## Próximo passo para melhorar de verdade

Escrever um conjunto novo de perguntas (artigos ainda não usados), congelar o gabarito antes de rodar, e só então testar V2 e ajustes no veto. Para a causa 4, avaliar um verificador de suporte (LLM ou NLI) sobre o trecho citado.
