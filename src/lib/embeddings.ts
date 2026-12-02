import os from "node:os";
import path from "node:path";
import { getEnv } from "./env";

export const EMBEDDING_DIM = 384;

type Extractor = (
  input: string | string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: Float32Array; dims: number[] }>;

const globalForModel = globalThis as unknown as { __docragExtractor?: Promise<Extractor> };

function loadExtractor(): Promise<Extractor> {
  if (!globalForModel.__docragExtractor) {
    globalForModel.__docragExtractor = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = process.env.VERCEL
        ? path.join(os.tmpdir(), "docrag-models")
        : path.join(process.cwd(), ".cache", "models");
      const extractor = await pipeline("feature-extraction", getEnv().EMBEDDING_MODEL, { dtype: "q8" });
      return extractor as unknown as Extractor;
    })();
  }
  return globalForModel.__docragExtractor;
}

/** Gera embeddings normalizados (norma 1) para uma lista de textos. */
let inferenceQueue: Promise<unknown> = Promise.resolve();

export function embed(texts: string[]): Promise<number[][]> {
  // Serializa as chamadas: uma inferência ONNX por vez evita pico de memória sob concorrência.
  const run = inferenceQueue.then(() => embedNow(texts));
  inferenceQueue = run.catch(() => undefined);
  return run;
}

async function embedNow(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const extractor = await loadExtractor();
  const output = await extractor(texts, { pooling: "mean", normalize: true });
  const dim = output.dims[output.dims.length - 1] ?? EMBEDDING_DIM;
  if (dim !== EMBEDDING_DIM) {
    throw new Error(`Modelo de embedding gera ${dim} dimensões; o schema espera ${EMBEDDING_DIM}.`);
  }
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    vectors.push(Array.from(output.data.slice(i * dim, (i + 1) * dim)));
  }
  return vectors;
}

export async function embedOne(text: string): Promise<number[]> {
  const [vector] = await embed([text]);
  if (!vector) throw new Error("Falha ao gerar embedding.");
  return vector;
}
