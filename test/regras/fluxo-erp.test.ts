import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ErpAlpha } from "../../src/erp/erp-alpha.ts";
import type { ErpBeta } from "../../src/erp/erp-beta.ts";
import { getErpAdapter } from "../../src/erp/registry.ts";
import { dispatchOnce } from "../../src/outbox/worker.ts";
import { criarPoolApp } from "../fixtures/db.ts";
import { logEspiao } from "../fixtures/outbox.ts";
import { ATEND_A, ATEND_B, FARM_A, FARM_B, aprovar, montarApp, receber } from "./ajudantes.ts";

// Regra: a aprovação só grava o evento na outbox; quem entrega é o worker, ao ERP da farmácia dona.
// Adaptadores reais do registry; cada teste confere só os pedidos das próprias receitas.
let pool: pg.Pool;
let app: FastifyInstance;

const alpha = getErpAdapter("erp-alpha") as ErpAlpha;
const beta = getErpAdapter("erp-beta") as ErpBeta;
const noAlpha = (id: string) => [...alpha.recebidos.values()].filter((p) => p.referencia === id);
const noBeta = (id: string) => [...beta.recebidos.values()].filter((p) => p.order.externalId === id);
// Rodada do worker só nos dois tenants do seed que este arquivo usa, não nos tenants de outros testes.
// Os dois juntos: a receita de A não chega ao erp-beta mesmo com a rodada passando pelo tenant B.
const despachar = () =>
  dispatchOnce(pool, logEspiao().log, getErpAdapter, { soTenants: [FARM_A.tenantId, FARM_B.tenantId] });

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

describe("entrega ao ERP pela outbox", () => {
  it("a receita aprovada da farmácia A chega só ao erp-alpha depois de uma rodada do worker", async () => {
    const id = await receber(app, ATEND_A, 1);
    expect((await aprovar(app, FARM_A, id)).statusCode).toBe(200);
    expect(noAlpha(id)).toHaveLength(0); // aprovar não chama o ERP

    await despachar();

    expect(noAlpha(id)).toHaveLength(1);
    expect(noBeta(id)).toHaveLength(0);
  });

  it("a receita aprovada da farmácia B chega só ao erp-beta depois de uma rodada do worker", async () => {
    const id = await receber(app, ATEND_B, 2);
    expect((await aprovar(app, FARM_B, id)).statusCode).toBe(200);
    expect(noBeta(id)).toHaveLength(0); // aprovar não chama o ERP

    await despachar();

    expect(noBeta(id)).toHaveLength(1);
    expect(noAlpha(id)).toHaveLength(0);
  });
});
