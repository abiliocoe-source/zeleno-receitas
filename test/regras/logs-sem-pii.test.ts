import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dispatchOnce } from "../../src/outbox/worker.ts";
import { criarPoolApp } from "../fixtures/db.ts";
import { capturaDeLog } from "../fixtures/receitas.ts";
import { ATEND_A, FARM_A, aprovar, consultar, montarApp, receber } from "./ajudantes.ts";

// Regra: log só com IDs. Nunca nome, CPF, data de nascimento nem texto da receita.
// Captura o log do app e o do worker (o server.ts passa app.log ao worker), no fluxo completo.
const CPF = "123.456.789-00";
const NOME = "João Carlos Silva";

let pool: pg.Pool;
let app: FastifyInstance;
let log: ReturnType<typeof capturaDeLog>;

beforeAll(() => {
  pool = criarPoolApp();
});
beforeEach(() => {
  log = capturaDeLog();
  app = montarApp(pool, { logLevel: "trace", logStream: log.stream });
});
afterEach(async () => {
  await app.close();
});
afterAll(async () => {
  await pool.end();
});

async function fluxoCompleto(): Promise<string> {
  const id = await receber(app, ATEND_A, 1);
  expect((await consultar(app, FARM_A, id)).statusCode).toBe(200);
  expect((await aprovar(app, FARM_A, id)).statusCode).toBe(200);
  // Rodada só no tenant do seed deste fluxo (tenant-a), não nos tenants de outros testes.
  await dispatchOnce(pool, app.log, undefined, { soTenants: [FARM_A.tenantId] });
  return id;
}

describe("logs sem dado de paciente", () => {
  it("o log do fluxo completo, da receita recebida até o ERP, não contém o CPF do paciente", async () => {
    const id = await fluxoCompleto();

    expect(log.tudo()).toContain(id); // controle: o log capturou o fluxo
    expect(log.tudo()).not.toContain(CPF);
  });

  it("o log do fluxo completo, da receita recebida até o ERP, não contém o nome do paciente", async () => {
    const id = await fluxoCompleto();

    expect(log.json().some((l) => l.prescriptionId === id && l.msg === "entregue")).toBe(true); // o worker logou aqui
    expect(log.tudo()).not.toContain(NOME);
  });
});
