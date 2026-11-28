import "dotenv/config";
import { closePool } from "../src/lib/db";
import { deleteExpired } from "../src/lib/documents";

deleteExpired()
  .then((n) => console.info(`${n} documento(s) privado(s) expirado(s) removido(s).`))
  .catch((error: Error) => {
    console.error("Falha na limpeza:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
