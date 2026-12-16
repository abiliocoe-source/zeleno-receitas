import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { expect } from "vitest";
import { buildApp, type OpcoesDoApp } from "../../src/app.ts";
import type { Auth } from "../../src/auth/tipos.ts";
import { withTenant } from "../../src/db/withTenant.ts";
import { MockExtractor } from "../../src/prescriptions/extractor.ts";
import { carregarCatalogo } from "../../src/prescriptions/mock-catalog.ts";
import { SEGREDO_TESTE } from "../fixtures/auth.ts";
import { PASTA_FIXTURES, cabecalho, lerExemplo } from "../fixtures/receitas.ts";

// Ajudantes dos testes de regras. Só o pool zeleno_app (criarPoolApp): nada aqui ignora a RLS.
// Usuários do seed (db/seed.sql): tenant-a no erp-alpha, tenant-b no erp-beta.
export const FARM_A: Auth = { userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" };
export const ATEND_A: Auth = { userId: "u-atend-a", tenantId: "tenant-a", role: "attendant" };
export const FARM_B: Auth = { userId: "u-farm-b", tenantId: "tenant-b", role: "pharmacist" };
export const ATEND_B: Auth = { userId: "u-atend-b", tenantId: "tenant-b", role: "attendant" };

export function montarApp(pool: pg.Pool, extras: Partial<OpcoesDoApp> = {}): FastifyInstance {
  return buildApp({
    pool,
    jwtSecret: SEGREDO_TESTE,
    nodeEnv: "test",
    logLevel: "silent",
    extractor: new MockExtractor(carregarCatalogo(PASTA_FIXTURES)),
    ...extras,
  });
}

// Recebe a receita fictícia n pela rota, com o token de quem atende. Devolve o id.
export async function receber(app: FastifyInstance, auth: Auth, n: 1 | 2): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/prescriptions",
    headers: await cabecalho(auth),
    payload: { text: lerExemplo(n).txt },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

export const aprovar = async (app: FastifyInstance, auth: Auth, id: string) =>
  app.inject({ method: "POST", url: `/prescriptions/${id}/approve`, headers: await cabecalho(auth) });

export const consultar = async (app: FastifyInstance, auth: Auth, id: string) =>
  app.inject({ method: "GET", url: `/prescriptions/${id}`, headers: await cabecalho(auth) });

// Linhas de uma receita numa tabela, vistas de dentro do tenant (RLS ligada).
export function contarDaReceita(
  pool: pg.Pool,
  tenantId: string,
  tabela: "audit_log" | "erp_outbox",
  prescriptionId: string,
): Promise<number> {
  return withTenant(pool, tenantId, async (client) => {
    const r = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${tabela} WHERE prescription_id = $1`, [
      prescriptionId,
    ]);
    return Number(r.rows[0]!.n);
  });
}

export function lerReceita(
  pool: pg.Pool,
  tenantId: string,
  id: string,
): Promise<{ status: string; approved_by: string | null } | undefined> {
  return withTenant(pool, tenantId, async (client) => {
    const r = await client.query<{ status: string; approved_by: string | null }>(
      "SELECT status, approved_by FROM prescriptions WHERE id = $1",
      [id],
    );
    return r.rows[0];
  });
}
