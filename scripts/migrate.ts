import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { closePool, getPool } from "../src/lib/db";

async function main() {
  const sql = await readFile(path.join(process.cwd(), "db", "schema.sql"), "utf8");
  await getPool().query(sql);
  console.info("Schema aplicado.");
}

main()
  .catch((error: Error) => {
    console.error("Falha na migração:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
