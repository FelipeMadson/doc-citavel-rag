# Resultados da avaliação

Data: 2026-11-28 · commit do código medido: `05dad9f`

49 perguntas com gabarito (regulamento de graduação do IFB) e 10 fora do documento, com recusa esperada. Banco: 3 PDFs de exemplo disputando o ranking. Embeddings multilíngues locais, resposta extrativa (sem LLM). Como pontuar e quem escreveu: [README](README.md).

As perguntas se dividem em **desenvolvimento** (13 com gabarito + 2 de recusa), olhadas ao ajustar limiar e recusa, e **teste** (36 + 8), que não foram consultadas ao ajustar. O número a citar é o do teste.

## Teste

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 36.1% (13/36) | 63.9% (23/36) | 75.0% (27/36) | 27.8% (10/36) | n/a | n/a | 38.9% (14/36) | 100.0% (8/8) |
| Só tsvector (página) | 38.9% (14/36) | 83.3% (30/36) | 86.1% (31/36) | 47.2% (17/36) | n/a | n/a | 61.1% (22/36) | 100.0% (8/8) |
| Híbrido RRF (página) | 52.8% (19/36) | 86.1% (31/36) | 91.7% (33/36) | 50.0% (18/36) | n/a | n/a | 63.9% (23/36) | 100.0% (8/8) |
| Híbrido + chunk por artigo | 63.9% (23/36) | 86.1% (31/36) | 94.4% (34/36) | 69.4% (25/36) | 72.2% (26/36) | 52.8% (19/36) | 83.3% (30/36) | 100.0% (8/8) |

## Desenvolvimento

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 38.5% (5/13) | 61.5% (8/13) | 76.9% (10/13) | 23.1% (3/13) | n/a | n/a | 38.5% (5/13) | 100.0% (2/2) |
| Só tsvector (página) | 53.8% (7/13) | 69.2% (9/13) | 76.9% (10/13) | 61.5% (8/13) | n/a | n/a | 69.2% (9/13) | 50.0% (1/2) |
| Híbrido RRF (página) | 61.5% (8/13) | 61.5% (8/13) | 61.5% (8/13) | 46.2% (6/13) | n/a | n/a | 69.2% (9/13) | 50.0% (1/2) |
| Híbrido + chunk por artigo | 61.5% (8/13) | 69.2% (9/13) | 69.2% (9/13) | 61.5% (8/13) | 61.5% (8/13) | 46.2% (6/13) | 92.3% (12/13) | 100.0% (2/2) |

## Tudo junto

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 36.7% (18/49) | 63.3% (31/49) | 75.5% (37/49) | 26.5% (13/49) | n/a | n/a | 38.8% (19/49) | 100.0% (10/10) |
| Só tsvector (página) | 42.9% (21/49) | 79.6% (39/49) | 83.7% (41/49) | 51.0% (25/49) | n/a | n/a | 63.3% (31/49) | 90.0% (9/10) |
| Híbrido RRF (página) | 55.1% (27/49) | 79.6% (39/49) | 83.7% (41/49) | 49.0% (24/49) | n/a | n/a | 65.3% (32/49) | 90.0% (9/10) |
| Híbrido + chunk por artigo | 63.3% (31/49) | 81.6% (40/49) | 87.8% (43/49) | 67.3% (33/49) | 69.4% (34/49) | 51.0% (25/49) | 85.7% (42/49) | 100.0% (10/10) |

recall@k = um trecho que cobre a página do gabarito aparece entre os k primeiros devolvidos (trecho por artigo cobre as páginas em que o artigo está). "Citou a página certa" = o sistema respondeu e alguma citação final aponta para a página do gabarito. "Citou o artigo certo" e "a subunidade certa" só existem nos trechos por artigo: a citação traz o rótulo (ex.: Art. 22, §2º, II) e ele é igual ao do gabarito ou está dentro dele.

## Teste: onde a variante por artigo não citou o artigo certo

| id | pergunta | gabarito | o que a variante por artigo fez |
|---|---|---|---|
| q03 | Preciso ter terminado o ensino médio para me matricular na graduação? | Art. 20, parágrafo único (p. 10) | recusou |
| q11 | Com quantos por cento de faltas sem justificativa eu sou considerado em abandono de curso? | Art. 28, III (p. 12) | recusou |
| q12 | Como faço para trancar uma disciplina? | Art. 29 (p. 13) | respondeu (top: lgpd-agentes-tratamento:p9, Art. 34 (VII a IX), lgpd-agentes-tratamento:p8) |
| q20 | Tive a matrícula cancelada, posso pedir reintegração? | Art. 33, §2º (p. 14) | recusou |
| q30 | Qual a nota mínima para ser aprovado no exame de proficiência? | Art. 51 (p. 20) | respondeu (top: Art. 65, Art. 49 (§ 1º a § 3º), Art. 48 (§ 1º a § 2º)) |
| q31 | Quem pode fazer o exame de reconhecimento de saberes extraordinário? | Art. 53, §1º, II (p. 20) | recusou |
| q35 | Qual a nota mínima para passar em uma disciplina? | Art. 65 (p. 24) | respondeu (top: Art. 50, Art. 34 (VII a IX), Art. 29 (§ 1º a § 2º)) |
| q38 | Perdi uma prova, até quando posso pedir uma segunda chamada? | Art. 67, §1º (p. 24) | respondeu (top: Art. 33 (§ 1º a § 2º), Art. 34 (I a VI), Art. 34 (Parágrafo único)) |
| q39 | Posso faltar a uma prova por causa da minha religião? | Art. 68 (p. 25) | recusou |
| q48 | Como é calculado o Índice de Rendimento Acadêmico (IRA)? | Art. 99, §4º (p. 33) | recusou |

## Desenvolvimento: idem

| id | pergunta | gabarito | o que a variante por artigo fez |
|---|---|---|---|
| q13 | Se eu trancar disciplinas, preciso manter alguma matriculada? | Art. 29, §1º (p. 13) | respondeu (top: Art. 28 (I a III), Art. 39 (I a II), Art. 93) |
| q17 | Estou grávida, posso trancar fora do prazo do calendário? | Art. 31, III (p. 14) | recusou |
| q33 | Qual o limite de carga horária que posso aproveitar de outros cursos? | Art. 59, §10 (p. 22) | respondeu (top: Art. 7 (§ 1º a § 2º), Art. 12 (§ 1º), Art. 27) |
| q37 | Falta com atestado médico é abonada? | Art. 67 (p. 24) | respondeu (top: lgpd-agentes-tratamento:p12, Art. 77 (I a VI), Art. 77 (VIII a § 3º)) |
| q41 | O professor tem prazo para devolver as notas das avaliações? | Art. 64, VII (p. 24) | respondeu (top: Art. 30 (§ 1º), Art. 24, Art. 22 (§ 2º a § 3º)) |

Reprodução: `npm run download && npm run db:migrate && npm run ingest -- --force && npm run eval`.

## Holdout: medição independente

Data: 2026-11-28 · commit do código medido: `ea65765` (base), gabarito congelado no commit `8fc1cbb` antes de qualquer execução.

16 perguntas novas em [`perguntas-holdout.jsonl`](perguntas-holdout.jsonl): 12 com gabarito (artigo, parágrafo/inciso quando existe, página) e 4 fora do documento, com recusa esperada. As perguntas foram escritas lendo o texto extraído do PDF do regulamento (artigos ainda não usados em `perguntas.jsonl`), sem rodar a busca nem olhar nenhuma saída do sistema antes de fechar o gabarito. Cada citação foi conferida contra o parser hierárquico (`locate`), 12/12 localizadas e na página declarada, antes da primeira execução. Reprodução: `npm run eval -- --split=holdout`.

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 58.3% (7/12) | 83.3% (10/12) | 83.3% (10/12) | 16.7% (2/12) | n/a | n/a | 16.7% (2/12) | 100.0% (4/4) |
| Só tsvector (página) | 41.7% (5/12) | 91.7% (11/12) | 91.7% (11/12) | 25.0% (3/12) | n/a | n/a | 25.0% (3/12) | 50.0% (2/4) |
| Híbrido RRF (página) | 66.7% (8/12) | 91.7% (11/12) | 100.0% (12/12) | 25.0% (3/12) | n/a | n/a | 25.0% (3/12) | 50.0% (2/4) |
| Híbrido + chunk por artigo (o que a API usa) | 75.0% (9/12) | 100.0% (12/12) | 100.0% (12/12) | 83.3% (10/12) | 75.0% (9/12) | 50.0% (6/12) | 83.3% (10/12) | 50.0% (2/4) |

### Busca geral x busca por documento (`docId`)

A API aceita restringir a busca a um documento (campo `docId`, usado quando o usuário seleciona um PDF no menu). Rodei as 12 perguntas com gabarito das duas formas: busca geral (3 documentos competindo) e busca restrita ao `ifb-odp-graduacao`. Resultado idêntico nas duas:

| Métrica | Busca geral | Busca por `docId` |
|---|---|---|
| citou o artigo certo | 75.0% (9/12) | 75.0% (9/12) |
| citou a subunidade certa | 50.0% (6/12) | 50.0% (6/12) |
| respondeu quando havia resposta | 83.3% (10/12) | 83.3% (10/12) |
| citou fonte fora do documento esperado | 0/12 | 0/12 |

Com só 3 documentos no acervo e nenhuma das 12 perguntas competindo de verdade com os outros dois (LGPD/ANPD), restringir por `docId` não mudou nada aqui: a busca geral já não confundia documento. O ganho do `docId` deve aparecer quando o acervo tiver documentos no mesmo assunto (dois regulamentos de graduação, por exemplo) — caso não coberto por este holdout.

### Onde errou

- **Recusa (2/4 falharam):** "Posso fazer um intercâmbio internacional como estudante durante a graduação?" (h15) e "Qual é a nota de corte do SISU para entrar no meu curso este ano?" (h16) foram respondidas em vez de recusadas — citando Art. 22/35 e Art. 19/51/57, respectivamente. "Qual é o valor da bolsa permanência...?" (h13) e a pergunta sobre vagas do vestibular (h14) foram recusadas corretamente. (Correção: uma leitura anterior desta seção trocara h13 por h16 nas duas que falham; conferido de novo em `eval/investigacao-holdout.md` e por execução direta em 2026-11-28.) São perguntas adversariais de propósito (vocabulário parecido com Art. 22/35 e Art. 19/51, cosseno acima do limiar), criadas para testar o limite do limiar, não erros aleatórios.
- **Artigo certo (3/12 falharam):** não investigado a fundo por escopo deste gate; ver `npm run eval -- "<pergunta>"` para o detalhe de cada uma.

### Limites desta medição

- 12 perguntas com gabarito: cada acerto vale ~8 pontos percentuais, margem de erro grande.
- Testadas só contra o regulamento do IFB (único documento do acervo com artigos); a comparação `docId` não teve chance de mostrar diferença porque não há dois documentos do mesmo assunto no acervo de exemplo.
- 2 das 4 recusas foram escolhidas sabendo que colidiam em vocabulário com o regulamento (bolsa→rendimento, SISU→ingresso), então a taxa de recusa correta (50%) é mais pessimista que a do conjunto de regressão (`teste`, 100%), que não tinha esse cuidado adversarial — não são comparáveis diretamente.
- Gabarito sem revisão humana: conferido só contra o parser (localização e página), não contra uma segunda leitura independente da pergunta.

## Controle: Regimento Geral do IFCE (corpus novo)

Data: 2026-11-28 · commit do código medido: `b539169` (sem alteração; nenhum arquivo em `src/` mudou nesta execução) · gabarito congelado no commit `cc7f25e`, antes de qualquer execução.

10 perguntas em [`perguntas-controle.jsonl`](perguntas-controle.jsonl) sobre o Regimento Geral do IFCE (`data/ifce-regimento-geral.pdf`, documento até então usado só para medir cobertura do parser, nunca indexado para busca): 7 com gabarito e 3 fora do documento, com recusa esperada. Banco PostgreSQL isolado e novo (`docrag_eval_ifce`), separado do banco de desenvolvimento, com os 4 PDFs do acervo ingeridos (`npm run migrate && npm run ingest -- --force`, com `data/sources.json` tendo `ingest: true` temporariamente para o IFCE). Reprodução: `npm run eval:controle` (script novo, `scripts/eval-controle.ts`, que só lê `src/lib/search` e `src/lib/answer`; não altera o algoritmo).

| Métrica | Busca geral | Busca por `docId` |
|---|---|---|
| citou o artigo certo | 71.4% (5/7) | 71.4% (5/7) |
| citou a subunidade certa | 57.1% (4/7) | 71.4% (5/7) |
| respondeu quando havia resposta | 85.7% (6/7) | 85.7% (6/7) |
| recusa correta | 66.7% (2/3) | 66.7% (2/3) |
| citou fonte fora do documento esperado | 2/10 | 0/10 |

Ao contrário do holdout anterior (3 documentos sem concorrência de assunto), este acervo tem dois regulamentos de instituição federal de ensino competindo (IFB e IFCE). Sem `docId`, 2 das 10 perguntas trazem citação do documento errado (`ifb-odp-graduacao`, nas perguntas c05 e c10); com `docId` restringindo a busca ao IFCE, 0/10 — a busca geral já não garantia isolamento aqui, e o filtro por documento corrige isso, confirmando a lacuna que o holdout anterior não cobria. `docId` também mudou o acerto de subunidade (4/7 → 5/7, pergunta c02: Art. 4, II), porque sem o filtro um trecho concorrente do IFB entrou nos 5 primeiros candidatos. O comportamento da busca restrita por `docId` em si (repasse do campo, recusa sem citações fora de escopo) é o mesmo medido em `tests/isolamento.test.ts` desde `ea65765`; esta execução mede o efeito em corpus novo, não o código de isolamento.

**Onde errou (ambas as buscas):**
- Artigo certo: c02 (Art. 4 — recusou na busca geral) e c07 (Art. 10 — citou Art. 3/41/44) não acertaram.
- Recusa: c10 ("Qual é a mensalidade cobrada dos alunos matriculados nos cursos do IFCE?") foi respondida citando Art. 111/113, em vez de recusada.

**Limites:** 10 perguntas (margem de erro grande, ~10 pontos por acerto); gabarito conferido só pelo autor contra o PDF, sem segunda leitura independente; banco de avaliação isolado foi descartado após a medição.
