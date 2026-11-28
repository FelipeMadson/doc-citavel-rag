import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const questionSchema = z.object({
  id: z.string().regex(/^[qrhc]\d{2}$/),
  pergunta: z.string().min(8),
  documento: z.string().nullable(),
  /** Onde a resposta está. Ausente nas perguntas fora do documento. */
  gabarito: z
    .object({
      artigo: z.number().int().positive(),
      paragrafo: z.string().nullable(),
      inciso: z.string().nullable(),
      /** Páginas do PDF (1 = primeira página do arquivo) em que o trecho que responde aparece. */
      paginas: z.array(z.number().int().positive()).min(1),
    })
    .nullable(),
  /** true: a resposta correta é recusar. */
  recusa: z.boolean().optional(),
  /** 'dev': usadas para ajustar limiar e recusa. 'teste': regressão histórica; 'holdout': medição independente. */
  split: z.enum(["dev", "teste", "holdout", "controle"]),
});

export type EvalQuestion = z.infer<typeof questionSchema>;

/** Lê e valida eval/perguntas.jsonl; falha se uma linha violar o formato ou se faltar gabarito. */
export async function loadQuestions(file = path.join(import.meta.dirname, "perguntas.jsonl")): Promise<EvalQuestion[]> {
  const lines = (await readFile(file, "utf8")).split("\n").filter((l) => l.trim());
  const questions = lines.map((l, i) => {
    const parsed = questionSchema.safeParse(JSON.parse(l));
    if (!parsed.success) throw new Error(`perguntas.jsonl linha ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  });
  const ids = new Set(questions.map((q) => q.id));
  if (ids.size !== questions.length) throw new Error("perguntas.jsonl tem ids repetidos.");
  for (const q of questions) {
    if (q.recusa ? q.gabarito !== null : q.gabarito === null) throw new Error(`${q.id}: ou tem gabarito, ou é recusa.`);
  }
  return questions;
}
