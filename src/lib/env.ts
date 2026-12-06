import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL é obrigatório"),
  EMBEDDING_MODEL: z.string().default("Xenova/paraphrase-multilingual-MiniLM-L12-v2"),
  LLM_PROVIDER: z.enum(["extractive", "openai", "anthropic"]).default("extractive"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-haiku-4-5-20251001"),
  MIN_COSINE: z.coerce.number().min(0).max(1).default(0.35),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  // false: todos dividem a cota; true: X-Forwarded-For lido da direita; vercel: x-vercel-forwarded-for (definido pela Vercel).
  TRUST_PROXY: z.enum(["true", "false", "vercel"]).default("false"),
  // Quantos proxies confiáveis ficam na frente (X-Forwarded-For é lido da direita).
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(10).default(1),
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  // Teto de uploads por hora somando todos os clientes (por instância): contém quem troca de IP ou de sessão a cada envio.
  UPLOAD_GLOBAL_PER_HOUR: z.coerce.number().int().positive().default(60),
  // Padrão: Secure apenas em produção. Use false para testar via http://localhost com curl.
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Configuração de ambiente inválida: ${fields}`);
    }
    cached = parsed.data;
  }
  return cached;
}
