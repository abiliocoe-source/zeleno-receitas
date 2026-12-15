// Executa db/seed.sql (idempotente) como zeleno_admin (DATABASE_ADMIN_URL).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error("DATABASE_ADMIN_URL não definida");

const sql = await readFile(join(import.meta.dirname, "..", "db", "seed.sql"), "utf8");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(sql);
  console.log("seed aplicado");
} finally {
  await client.end();
}
