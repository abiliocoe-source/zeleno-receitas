import type pg from "pg";

// TODO acesso a dados de farmácia passa por aqui. O Postgres (RLS) esconde as outras farmácias.
// set_config(..., true) vale só dentro da transação: o tenant não vaza para o próximo uso do pool.
export async function withTenant<T>(
  pool: pg.Pool,
  tenantId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (typeof tenantId !== "string" || tenantId.trim() === "") {
    throw new Error("withTenant exige um tenantId não vazio");
  }
  const client = await pool.connect();
  let descartar = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Sem ROLLBACK a conexão pode estar em estado incerto: descarta em vez de devolver ao pool.
      // O erro original é o que importa e continua sendo o lançado.
      descartar = true;
    }
    throw err;
  } finally {
    client.release(descartar);
  }
}
