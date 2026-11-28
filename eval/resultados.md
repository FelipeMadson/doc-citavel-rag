# Resultados da avaliação

Data: 2026-11-28 · commit do código medido: `fac7389` (+ alterações locais ainda não commitadas)

49 perguntas com gabarito (regulamento de graduação do IFB) e 10 fora do documento, com recusa esperada. Banco: 3 PDFs de exemplo disputando o ranking. Embeddings multilíngues locais, resposta extrativa (sem LLM). Como pontuar e quem escreveu: [README](README.md).

As perguntas se dividem em **desenvolvimento** (13 com gabarito + 2 de recusa), olhadas ao ajustar limiar e recusa, e **teste** (36 + 8), que não foram consultadas ao ajustar. O número a citar é o do teste, **com a ressalva de que ele está contaminado** (ver [README](README.md#contaminação-do-conjunto-de-teste-e-holdout)): o limiar `STRONG_COSINE_ARTIGO` foi ajustado só no dev e o teste foi rodado uma única vez depois disso, mas o teste já havia sido visto antes do chunking de 700 caracteres e da exclusão do preâmbulo.

## Teste

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 36.1% (13/36) | 63.9% (23/36) | 75.0% (27/36) | 27.8% (10/36) | n/a | n/a | 41.7% (15/36) | 100.0% (8/8) |
| Só tsvector (página) | 38.9% (14/36) | 77.8% (28/36) | 83.3% (30/36) | 47.2% (17/36) | n/a | n/a | 61.1% (22/36) | 100.0% (8/8) |
| Híbrido RRF (página) | 61.1% (22/36) | 86.1% (31/36) | 91.7% (33/36) | 52.8% (19/36) | n/a | n/a | 66.7% (24/36) | 100.0% (8/8) |
| Híbrido + chunk por artigo | 63.9% (23/36) | 83.3% (30/36) | 94.4% (34/36) | 66.7% (24/36) | 69.4% (25/36) | 55.6% (20/36) | 83.3% (30/36) | 87.5% (7/8) |

## Desenvolvimento

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 38.5% (5/13) | 61.5% (8/13) | 76.9% (10/13) | 23.1% (3/13) | n/a | n/a | 38.5% (5/13) | 100.0% (2/2) |
| Só tsvector (página) | 53.8% (7/13) | 69.2% (9/13) | 84.6% (11/13) | 61.5% (8/13) | n/a | n/a | 69.2% (9/13) | 0.0% (0/2) |
| Híbrido RRF (página) | 61.5% (8/13) | 69.2% (9/13) | 69.2% (9/13) | 46.2% (6/13) | n/a | n/a | 69.2% (9/13) | 0.0% (0/2) |
| Híbrido + chunk por artigo | 69.2% (9/13) | 76.9% (10/13) | 84.6% (11/13) | 69.2% (9/13) | 61.5% (8/13) | 46.2% (6/13) | 92.3% (12/13) | 100.0% (2/2) |

## Tudo junto

| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |
|---|---|---|---|---|---|---|---|---|
| Só vetor (página) | 36.7% (18/49) | 63.3% (31/49) | 75.5% (37/49) | 26.5% (13/49) | n/a | n/a | 40.8% (20/49) | 100.0% (10/10) |
| Só tsvector (página) | 42.9% (21/49) | 75.5% (37/49) | 83.7% (41/49) | 51.0% (25/49) | n/a | n/a | 63.3% (31/49) | 80.0% (8/10) |
| Híbrido RRF (página) | 61.2% (30/49) | 81.6% (40/49) | 85.7% (42/49) | 51.0% (25/49) | n/a | n/a | 67.3% (33/49) | 80.0% (8/10) |
| Híbrido + chunk por artigo | 65.3% (32/49) | 81.6% (40/49) | 91.8% (45/49) | 67.3% (33/49) | 67.3% (33/49) | 53.1% (26/49) | 85.7% (42/49) | 90.0% (9/10) |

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
| q43 | Gestante tem direito a regime domiciliar? | Art. 77, VI (p. 28) | respondeu (top: Art. 79 (I a III), Art. 81, lgpd-agentes-tratamento:p9) |
| q48 | Como é calculado o Índice de Rendimento Acadêmico (IRA)? | Art. 99, §4º (p. 33) | recusou |
| r01 | Qual o valor da mensalidade do curso de graduação? | recusar | respondeu (top: lgpd-agentes-tratamento:p23, Art. 69, Art. 20) |

## Desenvolvimento: idem

| id | pergunta | gabarito | o que a variante por artigo fez |
|---|---|---|---|
| q13 | Se eu trancar disciplinas, preciso manter alguma matriculada? | Art. 29, §1º (p. 13) | respondeu (top: Art. 28 (I a III), Art. 39 (I a II), Art. 93) |
| q17 | Estou grávida, posso trancar fora do prazo do calendário? | Art. 31, III (p. 14) | recusou |
| q33 | Qual o limite de carga horária que posso aproveitar de outros cursos? | Art. 59, §10 (p. 22) | respondeu (top: Art. 7 (§ 1º a § 2º), Art. 12 (§ 1º), Art. 27) |
| q37 | Falta com atestado médico é abonada? | Art. 67 (p. 24) | respondeu (top: lgpd-agentes-tratamento:p12, Art. 77 (I a VI), Art. 77 (VIII a § 3º)) |
| q41 | O professor tem prazo para devolver as notas das avaliações? | Art. 64, VII (p. 24) | respondeu (top: Art. 66 (§ 1º a § 5º), Art. 66 (§ 6º), Art. 24) |

Reprodução: `npm run download && npm run db:migrate && npm run ingest -- --force && npm run eval`.
