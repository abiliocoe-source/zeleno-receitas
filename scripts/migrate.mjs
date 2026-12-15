// Aplica db/migrations/*.sql em ordem, como zeleno_admin (DATABASE_ADMIN_URL).
// Guarda o checksum de cada migration aplicada: se uma já aplicada mudou, falha.
// (Regra: nunca edite uma migration já commitada; crie outra.)
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

const dir = join(import.meta.dirname, "..", "db", "migrations");
const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error("DATABASE_ADMIN_URL não definida");

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await readFile(join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
    const { rows } = await client.query("SELECT checksum FROM schema_migrations WHERE name = $1", [file]);
    if (rows.length) {
      if (rows[0].checksum !== checksum) {
        throw new Error(`Migration ${file} já aplicada foi alterada. Crie uma nova em vez de editar.`);
      }
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [file, checksum]);
      await client.query("COMMIT");
      console.log(`migration aplicada: ${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      // não imprime err.detail (pode conter dado)
      throw new Error(`Falha na migration ${file}: ${err.code ?? "erro"} ${err.message}`);
    }
  }
} finally {
  await client.end();
}
