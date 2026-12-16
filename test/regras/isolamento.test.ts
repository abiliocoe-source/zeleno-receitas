import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withTenant } from "../../src/db/withTenant.ts";
import { criarPoolApp } from "../fixtures/db.ts";
import { ATEND_A, FARM_A, FARM_B, aprovar, consultar, lerReceita, montarApp, receber } from "./ajudantes.ts";

// Regra: o isolamento entre farmácias pertence ao banco (RLS), e a API não revela receita de outra.
let pool: pg.Pool;
let app: FastifyInstance;

beforeAll(() => {
  pool = criarPoolApp();
});
beforeEach(() => {
  app = montarApp(pool);
});
afterEach(async () => {
  await app.close();
});
afterAll(async () => {
  await pool.end();
});

describe("isolamento entre farmácias", () => {
  it("a farmácia B recebe 404 ao consultar uma receita da farmácia A", async () => {
    const id = await receber(app, ATEND_A, 1);

    const res = await consultar(app, FARM_B, id);

    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("not_found");
    expect((await consultar(app, FARM_A, id)).statusCode).toBe(200); // controle: a dona vê
  });

  it("a farmácia B recebe 404 ao aprovar uma receita da farmácia A, e a receita segue pendente", async () => {
    const id = await receber(app, ATEND_A, 1);

    const res = await aprovar(app, FARM_B, id);

    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("not_found");
    expect(await lerReceita(pool, "tenant-a", id)).toEqual({ status: "PENDING_REVIEW", approved_by: null });
  });

  it("uma consulta direta com withTenant('tenant-b') não acha a receita da farmácia A", async () => {
    const id = await receber(app, ATEND_A, 1);

    const vistoPorB = await withTenant(pool, "tenant-b", (c) =>
      c.query("SELECT id FROM prescriptions WHERE id = $1", [id]),
    );
    const vistoPorA = await withTenant(pool, "tenant-a", (c) =>
      c.query("SELECT id FROM prescriptions WHERE id = $1", [id]),
    );

    expect(vistoPorB.rows).toEqual([]);
    expect(vistoPorA.rows).toEqual([{ id }]); // controle: a linha existe
  });
});
