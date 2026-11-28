import { z } from "zod";

export const MAX_QUESTION_CHARS = 500;
export const MIN_QUESTION_CHARS = 3;

export const docIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "id de documento inválido");

export const askBodySchema = z
  .object({
    collection: z.enum(["exemplos", "minha"], { error: 'collection deve ser "exemplos" ou "minha"' }).default("exemplos"),
    docId: docIdSchema.optional(),
    question: z
      .string({ error: "question deve ser texto" })
      .transform(normalizeQuestion)
      .pipe(z.string().min(MIN_QUESTION_CHARS, `A pergunta precisa ter ao menos ${MIN_QUESTION_CHARS} caracteres`)
      .max(MAX_QUESTION_CHARS, `A pergunta pode ter no máximo ${MAX_QUESTION_CHARS} caracteres`)),
  })
  .strict();

export const collectionQuerySchema = z
  .enum(["exemplos", "minha"], { error: 'collection deve ser "exemplos" ou "minha"' })
  .default("exemplos");

export const pageParamSchema = z
  .string({ error: "página inválida" })
  .regex(/^\d+$/, "página inválida")
  .transform(Number)
  .pipe(z.number().int("página deve ser inteira").min(1, "página começa em 1").max(10_000, "página fora do limite"));

/** Troca caracteres de controle por espaço e normaliza espaços. */
export function normalizeQuestion(question: string): string {
  let out = "";
  for (const ch of question) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

export const articleParamSchema = z
  .string({ error: "artigo inválido" })
  .regex(/^\d+$/, "artigo inválido")
  .transform(Number)
  .pipe(z.number().int("artigo deve ser inteiro").min(1, "artigo começa em 1").max(10_000, "artigo fora do limite"));
