import { randomUUID } from "node:crypto";
import pg from "pg";

// Os testes usam SEMPRE o banco zeleno_test (nunca o zeleno de desenvolvimento).
export const TEST_DB = "zeleno_test";

// Fora do Docker (npm test direto no host) as variáveis não existem: usa o Postgres do compose,
// publicado só em 127.0.0.1:55432. Valores de desenvolvimento; dentro do contêiner as variáveis mandam.
export const URL_APP_PADRAO = "postgres://zeleno_app:zeleno_app_dev@127.0.0.1:55432/zeleno";
export const URL_ADMIN_PADRAO = "postgres://zeleno_admin:zeleno_admin_dev@127.0.0.1:55432/zeleno";

export function urlDoBancoDeTeste(base: string | undefined): string {
  if (!base) throw new Error("URL do banco não definida no ambiente");
  const u = new URL(base);
  u.pathname = `/${TEST_DB}`;
  return u.toString();
}

// Pool zeleno_app (sem superuser, sem BYPASSRLS): é o único que vale para asserção de isolamento.
export function criarPoolApp(max = 5): pg.Pool {
  return new pg.Pool({ connectionString: urlDoBancoDeTeste(process.env.DATABASE_URL ?? URL_APP_PADRAO), max });
}

// Pool zeleno_admin: só para preparar e limpar dados. Ignora RLS, nunca use para provar isolamento.
export function criarPoolAdmin(): pg.Pool {
  return new pg.Pool({ connectionString: urlDoBancoDeTeste(process.env.DATABASE_ADMIN_URL ?? URL_ADMIN_PADRAO), max: 2 });
}

// Dados fictícios do seed (db/seed.sql).
export const TENANT_A = "tenant-a";
export const TENANT_B = "tenant-b";
export const FARMACEUTICO_A = "u-farm-a";
export const FARMACEUTICO_B = "u-farm-b";
export const ATENDENTE_A = "u-atend-a";
export const ATENDENTE_B = "u-atend-b";

// Cria uma receita via admin (setup) e devolve o id. Registra para limpeza posterior.
export async function criarReceita(
  admin: pg.Pool,
  tenantId: string,
  criadas: string[],
): Promise<string> {
  const id = randomUUID();
  await admin.query(
    "INSERT INTO prescriptions (id, tenant_id, source) VALUES ($1, $2, 'text')",
    [id, tenantId],
  );
  criadas.push(id);
  return id;
}

// Apaga só o que o teste criou (filhos primeiro).
export async function limparReceitas(admin: pg.Pool, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await admin.query("DELETE FROM erp_outbox WHERE prescription_id = ANY($1::uuid[])", [ids]);
  await admin.query("DELETE FROM audit_log WHERE prescription_id = ANY($1::uuid[])", [ids]);
  await admin.query("DELETE FROM prescriptions WHERE id = ANY($1::uuid[])", [ids]);
  ids.length = 0;
}
