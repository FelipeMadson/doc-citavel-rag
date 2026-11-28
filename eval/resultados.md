# Resultados da avaliação

Data: 2026-11-28 · commit do código medido: `42d03cf`

49 perguntas com gabarito (documento: regulamento de graduação do IFB) e 10 fora do documento, com recusa esperada. Banco: 3 PDFs de exemplo indexados, 3 documentos disputando o ranking. Embeddings multilíngues locais, `MIN_COSINE`=0,35, resposta extrativa (sem LLM). Como pontuar: [README](README.md).

| Modo | recall@1 | recall@3 | recall@5 | citou a página certa | respondeu quando havia resposta | recusa correta (fora do documento) |
|---|---|---|---|---|---|---|
| Só vetor | 38.8% (19/49) | 61.2% (30/49) | 73.5% (36/49) | 26.5% (13/49) | 40.8% (20/49) | 100.0% (10/10) |
| Só tsvector | 42.9% (21/49) | 79.6% (39/49) | 83.7% (41/49) | 53.1% (26/49) | 65.3% (32/49) | 80.0% (8/10) |
| Híbrido RRF | 55.1% (27/49) | 79.6% (39/49) | 83.7% (41/49) | 51.0% (25/49) | 67.3% (33/49) | 80.0% (8/10) |

recall@k = a página certa aparece entre os k primeiros trechos devolvidos. "Citou a página certa" = o sistema respondeu e alguma citação final aponta para a página do gabarito.

## Perguntas que o híbrido erra

| id | pergunta | gabarito | o que o híbrido fez |
|---|---|---|---|
| q12 | Como faço para trancar uma disciplina? | Art. 29 (p. 13) | respondeu (top: lgpd-agentes-tratamento:p8, lgpd-agentes-tratamento:p9, p27) |
| q13 | Se eu trancar disciplinas, preciso manter alguma matriculada? | Art. 29, §1 (p. 13) | respondeu (top: p12, p12, lgpd-agentes-tratamento:p22) |
| q17 | Estou grávida, posso trancar fora do prazo do calendário? | Art. 31, III (p. 14) | recusou |
| q33 | Qual o limite de carga horária que posso aproveitar de outros cursos? | Art. 59, §10 (p. 22) | respondeu (top: p6, p34, p2) |
| q37 | Falta com atestado médico é abonada? | Art. 67 (p. 24) | respondeu (top: lgpd-agentes-tratamento:p12, p28, p28) |
| q38 | Perdi uma prova, até quando posso pedir uma segunda chamada? | Art. 67, §1 (p. 24) | respondeu (top: p14, p15, p19) |
| q40 | Qual a frequência mínima para ser aprovado? | Art. 69, §1 (p. 25) | respondeu (top: p21, p19, p24) |
| q41 | O professor tem prazo para devolver as notas das avaliações? | Art. 64, VII (p. 24) | recusou |
| r03 | Quantas horas de estágio preciso cumprir no curso de Sistemas para Internet? | recusar | respondeu (top: p2, anpd-seguranca-atpp:p12, p9) |
| r07 | Qual o salário de um professor do IFB? | recusar | respondeu (top: p2, p3, anpd-seguranca-atpp:p15) |

Reprodução: `npm run download && npm run ingest && npm run eval`.
