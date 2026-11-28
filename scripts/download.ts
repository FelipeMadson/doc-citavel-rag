import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const sourceSchema = z.array(
  z.object({
    id: z.string(),
    file: z.string().regex(/^[a-z0-9-]+\.pdf$/),
    sourceUrl: z.url({ protocol: /^https?$/ }),
    downloadUrl: z.url({ protocol: /^https?$/ }).optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
);

const dataDir = path.join(process.cwd(), "data");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function main() {
  const sources = sourceSchema.parse(JSON.parse(await readFile(path.join(dataDir, "sources.json"), "utf8")));
  await mkdir(dataDir, { recursive: true });
  let failed = 0;

  for (const source of sources) {
    const target = path.join(dataDir, source.file);
    const current = await readFile(target).catch(() => null);
    if (current && sha(current) === source.sha256) {
      console.log(`${source.id}: já baixado`);
      continue;
    }

    const response = await fetch(source.downloadUrl ?? source.sourceUrl, { redirect: "follow" });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const hash = sha(bytes);
    if (!response.ok || hash !== source.sha256) {
      console.error(`${source.id}: falhou (HTTP ${response.status}, sha256 ${hash.slice(0, 12)}…, esperado ${source.sha256.slice(0, 12)}…)`);
      failed++;
      continue;
    }
    await writeFile(target, bytes);
    console.log(`${source.id}: baixado (${(bytes.length / 1024).toFixed(0)} KB, sha256 conferido)`);
  }

  if (failed) {
    console.error(`${failed} arquivo(s) não conferem. Baixe manualmente pelo sourceUrl em data/sources.json.`);
    process.exit(1);
  }
}

main();
