import pg from "pg";

// Pool do servidor: conecta como zeleno_app (DATABASE_URL). Nunca use a conexão de admin aqui.
export function createPool(connectionString = process.env.DATABASE_URL): pg.Pool {
  if (!connectionString) throw new Error("DATABASE_URL não definida");
  return new pg.Pool({ connectionString });
}
