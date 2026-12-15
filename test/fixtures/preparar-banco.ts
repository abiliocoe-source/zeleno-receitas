import { execFileSync } from "node:child_process";
import { urlDoBancoDeTeste } from "./db.ts";

// Aplica migrations e seed no zeleno_test como zeleno_admin, reaproveitando os scripts do projeto.
// Ambos são idempotentes. Chamado no beforeAll (a imagem Docker não copia vitest.config.ts).
export function prepararBancoDeTeste(): void {
  const env = {
    ...process.env,
    DATABASE_ADMIN_URL: urlDoBancoDeTeste(process.env.DATABASE_ADMIN_URL),
  };
  for (const script of ["scripts/migrate.mjs", "scripts/seed.mjs"]) {
    execFileSync(process.execPath, [script], { env, stdio: "pipe" });
  }
}
