import { execFileSync } from "node:child_process";
import pg from "pg";
import { TEST_DB, URL_ADMIN_PADRAO, urlDoBancoDeTeste } from "./fixtures/db.ts";

// Roda uma vez por `npm test`, antes de qualquer arquivo. Deixa o zeleno_test zerado:
// migrations (idempotentes), TRUNCATE de todas as tabelas de dados e seed, tudo como zeleno_admin.
// Sem DROP (proibido pelo AGENTS.md). Os testes depois conectam como zeleno_app.
export default async function setup(): Promise<void> {
  const urlAdmin = urlDoBancoDeTeste(process.env.DATABASE_ADMIN_URL ?? URL_ADMIN_PADRAO);
  const env = { ...process.env, DATABASE_ADMIN_URL: urlAdmin };

  const admin = new pg.Client({ connectionString: urlAdmin });
  await admin.connect();
  try {
    // Trava: nunca limpa outro banco (o zeleno de desenvolvimento, por exemplo).
    const { rows } = await admin.query<{ banco: string }>("SELECT current_database() AS banco");
    if (rows[0]?.banco !== TEST_DB) {
      throw new Error(`globalSetup recusou limpar o banco "${rows[0]?.banco}": só limpa ${TEST_DB}`);
    }

    execFileSync(process.execPath, ["scripts/migrate.mjs"], { env, stdio: "pipe" });

    // schema_migrations fica: é o registro das migrations, não dado de teste.
    const tabelas = await admin.query<{ nome: string }>(
      `SELECT quote_ident(tablename) AS nome FROM pg_tables
       WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
    );
    if (tabelas.rows.length > 0) {
      await admin.query(`TRUNCATE ${tabelas.rows.map((t) => t.nome).join(", ")} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await admin.end();
  }

  execFileSync(process.execPath, ["scripts/seed.mjs"], { env, stdio: "pipe" });
}
