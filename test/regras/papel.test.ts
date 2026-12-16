import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarPoolApp } from "../fixtures/db.ts";
import { ATEND_A, aprovar, contarDaReceita, lerReceita, montarApp, receber } from "./ajudantes.ts";

// Regra: só quem tem o papel pharmacist aprova. O papel vem do token verificado.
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

describe("papel de quem aprova", () => {
  it("o atendente recebe 403 ao tentar aprovar uma receita", async () => {
    const id = await receber(app, ATEND_A, 1);

    const res = await aprovar(app, ATEND_A, id);

    expect(res.statusCode).toBe(403);
  });

  it("depois do 403 a receita continua PENDING_REVIEW, sem nada novo em audit_log nem em erp_outbox", async () => {
    const id = await receber(app, ATEND_A, 1);
    const auditoriaAntes = await contarDaReceita(pool, "tenant-a", "audit_log", id);
    const outboxAntes = await contarDaReceita(pool, "tenant-a", "erp_outbox", id);

    expect((await aprovar(app, ATEND_A, id)).statusCode).toBe(403);

    expect(await lerReceita(pool, "tenant-a", id)).toEqual({ status: "PENDING_REVIEW", approved_by: null });
    expect(await contarDaReceita(pool, "tenant-a", "audit_log", id)).toBe(auditoriaAntes);
    expect(await contarDaReceita(pool, "tenant-a", "erp_outbox", id)).toBe(outboxAntes);
    expect(outboxAntes).toBe(0);
  });
});
