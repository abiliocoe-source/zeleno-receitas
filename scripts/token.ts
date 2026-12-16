// Uso: npm run token -- <userId>   (imprime SÓ o token, válido por 1 hora; erros vão para o stderr)
// Acha o usuário só com zeleno_app: lista os tenants por tenant_ids() e procura dentro de withTenant.
// Assim não abre a conexão de admin fora de migrate, seed e testes.
import { validarJwtSecret } from "../src/auth/secret.ts";
import { assinarToken, chaveDoSegredo } from "../src/auth/token.ts";
import { PAPEIS, type Papel } from "../src/auth/tipos.ts";
import { createPool } from "../src/db/pool.ts";
import { withTenant } from "../src/db/withTenant.ts";

const userId = process.argv[2];
if (!userId) {
  console.error("uso: npm run token -- <userId>");
  process.exit(2);
}

const segredo = validarJwtSecret(process.env.JWT_SECRET);
const pool = createPool();
try {
  const { rows: tenants } = await pool.query<{ id: string }>("SELECT tenant_ids AS id FROM tenant_ids()");
  for (const { id: tenantId } of tenants) {
    const achado = await withTenant(pool, tenantId, async (client) => {
      const r = await client.query<{ id: string; tenant_id: string; role: string }>(
        "SELECT id, tenant_id, role FROM users WHERE id = $1",
        [userId],
      );
      return r.rows[0];
    });
    if (achado && (PAPEIS as readonly string[]).includes(achado.role)) {
      const token = await assinarToken(
        { userId: achado.id, tenantId: achado.tenant_id, role: achado.role as Papel },
        chaveDoSegredo(segredo),
      );
      console.log(token);
      process.exitCode = 0;
      break;
    }
  }
  if (process.exitCode === undefined) {
    console.error("usuário não encontrado");
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
