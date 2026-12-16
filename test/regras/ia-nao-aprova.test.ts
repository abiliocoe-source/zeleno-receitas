import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../../src/db/withTenant.ts";
import type { PrescriptionExtractor } from "../../src/prescriptions/extractor.ts";
import { criarPoolApp } from "../fixtures/db.ts";
import { cabecalho, lerExemplo } from "../fixtures/receitas.ts";
import { ATEND_A, contarDaReceita, lerReceita, montarApp } from "./ajudantes.ts";

// Regra: a IA nunca aprova. O que o extrator devolve passa pelo schema strictObject, que recusa "status";
// a receita só nasce PENDING_REVIEW, e só approvePrescription() muda isso.
let pool: pg.Pool;
let app: FastifyInstance | undefined;

const extratorQueDevolve = (valor: unknown): PrescriptionExtractor => ({ extract: async () => structuredClone(valor) });

async function enviar(extractor: PrescriptionExtractor) {
  app = montarApp(pool, { extractor });
  return app.inject({
    method: "POST",
    url: "/prescriptions",
    headers: await cabecalho(ATEND_A),
    payload: { text: lerExemplo(1).txt },
  });
}

const receitasDoTenantA = () =>
  withTenant(pool, "tenant-a", async (c) => Number((await c.query<{ n: string }>("SELECT count(*) AS n FROM prescriptions")).rows[0]!.n));

beforeAll(() => {
  pool = criarPoolApp();
});
afterEach(async () => {
  await app?.close();
  app = undefined;
});
afterAll(async () => {
  await pool.end();
});

describe("a IA não aprova receita", () => {
  it("quando o extrator devolve status APPROVED, a extração é recusada com 422 e nenhuma receita é criada", async () => {
    const antes = await receitasDoTenantA();

    const res = await enviar(
      extratorQueDevolve({ ...lerExemplo(1).json, status: "APPROVED", approved_by: "u-farm-a" }),
    );

    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_extraction");
    expect(await receitasDoTenantA()).toBe(antes);
  });

  it("quando o extrator devolve dados válidos, a receita nasce PENDING_REVIEW, sem aprovador e sem evento na outbox", async () => {
    const res = await enviar(extratorQueDevolve(lerExemplo(1).json));

    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    expect(res.json().status).toBe("PENDING_REVIEW");
    expect(await lerReceita(pool, "tenant-a", id)).toEqual({ status: "PENDING_REVIEW", approved_by: null });
    expect(await contarDaReceita(pool, "tenant-a", "erp_outbox", id)).toBe(0);
  });
});
