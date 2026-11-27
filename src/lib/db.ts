import { Pool } from "pg";
import { getEnv } from "./env";

const globalForPool = globalThis as unknown as { __docragPool?: Pool };

export function getPool(): Pool {
  if (!globalForPool.__docragPool) {
    globalForPool.__docragPool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 5 });
  }
  return globalForPool.__docragPool;
}

export async function closePool(): Promise<void> {
  await globalForPool.__docragPool?.end();
  globalForPool.__docragPool = undefined;
}

export function toVectorLiteral(vector: ArrayLike<number>): string {
  return `[${Array.from(vector).join(",")}]`;
}
