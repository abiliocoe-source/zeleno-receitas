import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import type { Auth } from "../src/auth/tipos.ts";
import { ErpAlpha, montarPedidoAlpha } from "../src/erp/erp-alpha.ts";
import { ErpBeta, montarPedidoBeta } from "../src/erp/erp-beta.ts";
import { getErpAdapter } from "../src/erp/registry.ts";
import { dispatchOnce } from "../src/outbox/worker.ts";
import { MockExtractor } from "../src/prescriptions/extractor.ts";
import { carregarCatalogo } from "../src/prescriptions/mock-catalog.ts";
import { SEGREDO_TESTE } from "./fixtures/auth.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import { aprovar, criarEvento, definirErp, lerEvento, logEspiao } from "./fixtures/outbox.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import {
  PASTA_FIXTURES,
  cabecalho,
  criarCenario,
  lerExemplo,
  limparCenario,
  type Cenario,
  type TenantDeTeste,
} from "./fixtures/receitas.ts";

// Da receita recebida até o ERP, com o registry real e o pool zeleno_app. A rota de aprovação não
// existe nesta branch: a aprovação e o evento na outbox são preparados pelo admin.
let pool: pg.Pool;
let admin: pg.Pool;
let c: Cenario;
let app: FastifyInstance;

const alpha = getErpAdapter("erp-alpha") as ErpAlpha;
const beta = getErpAdapter("erp-beta") as ErpBeta;

beforeAll(() => {
  prepararBancoDeTeste();
  pool = criarPoolApp();
  admin = criarPoolAdmin();
});
beforeEach(async () => {
  c = await criarCenario(admin);
  await definirErp(admin, c.b.tenantId, "erp-beta"); // A fica no erp-alpha do cenário
  app = buildApp({
    pool,
    jwtSecret: SEGREDO_TESTE,
    nodeEnv: "test",
    logLevel: "silent",
    extractor: new MockExtractor(carregarCatalogo(PASTA_FIXTURES)),
  });
});
afterEach(async () => {
  await app.close();
  await limparCenario(admin, c);
});
afterAll(async () => {
  await pool.end();
  await admin.end();
});

async function receber(t: TenantDeTeste, n: 1 | 2): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/prescriptions",
    headers: await cabecalho(t.atend),
    payload: { text: lerExemplo(n).txt },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

const get = async (auth: Auth, id: string) =>
  app.inject({ method: "GET", url: `/prescriptions/${id}`, headers: await cabecalho(auth) });

async function erpNoGet(t: TenantDeTeste, id: string): Promise<unknown> {
  const res = await get(t.farm, id);
  expect(res.statusCode).toBe(200);
  return res.json().erp;
}

const pedidosAlphaDe = (id: string) => [...alpha.recebidos].filter(([, p]) => p.referencia === id);
const pedidosBetaDe = (id: string) => [...beta.recebidos].filter(([, p]) => p.order.externalId === id);
// Rodada do worker só nos tenants do cenário: não toca em eventos de outra rodada de testes no mesmo banco.
const despachar = () => dispatchOnce(pool, logEspiao().log, getErpAdapter, { soTenants: [c.a.tenantId, c.b.tenantId] });

describe("da aprovação gravada até o ERP", () => {
  it("entrega a receita da farmácia A só ao erp-alpha e a da farmácia B só ao erp-beta", async () => {
    const idA = await receber(c.a, 1);
    const idB = await receber(c.b, 2);
    await aprovar(admin, c.a, idA);
    await aprovar(admin, c.b, idB);
    const eventoA = await criarEvento(admin, c.a.tenantId, idA);
    const eventoB = await criarEvento(admin, c.b.tenantId, idB);

    await despachar();

    expect(pedidosAlphaDe(idA)).toEqual([[eventoA, montarPedidoAlpha({ prescriptionId: idA, dados: lerExemplo(1).json })]]);
    expect(pedidosBetaDe(idB)).toEqual([[eventoB, montarPedidoBeta({ prescriptionId: idB, dados: lerExemplo(2).json })]]);
    expect(pedidosBetaDe(idA)).toEqual([]);
    expect(pedidosAlphaDe(idB)).toEqual([]);
    expect(await lerEvento(admin, eventoA)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(await lerEvento(admin, eventoB)).toEqual({ status: "DELIVERED", attempts: 1 });
  });

  it("não envia nada de uma receita sem evento na outbox, e envia a que tem", async () => {
    const semEvento = await receber(c.a, 1);
    const comEvento = await receber(c.a, 1);
    await aprovar(admin, c.a, semEvento);
    await aprovar(admin, c.a, comEvento);
    await criarEvento(admin, c.a.tenantId, comEvento);

    await despachar();

    expect(pedidosAlphaDe(semEvento)).toEqual([]);
    expect(pedidosAlphaDe(comEvento)).toHaveLength(1);
  });
});

describe("campo erp no GET /prescriptions/:id", () => {
  it("é null enquanto não há evento na outbox", async () => {
    const id = await receber(c.a, 1);
    expect(await erpNoGet(c.a, id)).toBeNull();
  });

  it("continua null quando o único evento da receita é de outro event_type, e aparece com o de aprovação", async () => {
    const id = await receber(c.a, 1);
    await criarEvento(admin, c.a.tenantId, id, "prescription.outro");
    expect(await erpNoGet(c.a, id)).toBeNull();

    await criarEvento(admin, c.a.tenantId, id);
    expect(await erpNoGet(c.a, id)).toEqual({ name: "erp-alpha", status: "PENDING", attempts: 0 });
  });

  it.each([
    { nome: "erp-alpha", t: (x: Cenario) => x.a, exemplo: 1 as const },
    { nome: "erp-beta", t: (x: Cenario) => x.b, exemplo: 2 as const },
  ])("mostra PENDING com 0 tentativas antes da rodada do worker e SENT com 1 depois, no $nome", async ({ nome, t, exemplo }) => {
    const dono = t(c);
    const id = await receber(dono, exemplo);
    await aprovar(admin, dono, id);
    await criarEvento(admin, dono.tenantId, id);
    expect(await erpNoGet(dono, id)).toEqual({ name: nome, status: "PENDING", attempts: 0 });

    await despachar();

    expect(await erpNoGet(dono, id)).toEqual({ name: nome, status: "SENT", attempts: 1 });
  });

  it("mostra FAILED com 5 tentativas quando a última tentativa falha", async () => {
    const erp = `erp-inexistente-${c.a.tenantId}`;
    await definirErp(admin, c.a.tenantId, erp);
    const id = await receber(c.a, 1);
    await aprovar(admin, c.a, id);
    const evento = await criarEvento(admin, c.a.tenantId, id);
    await admin.query("UPDATE erp_outbox SET attempts = 4 WHERE id = $1", [evento]);
    expect(await erpNoGet(c.a, id)).toEqual({ name: erp, status: "PENDING", attempts: 4 });

    await despachar();

    expect(await erpNoGet(c.a, id)).toEqual({ name: erp, status: "FAILED", attempts: 5 });
  });

  it("responde 404 ao outro tenant, mesmo com o tenant do dono na query e em header, e 200 ao dono", async () => {
    const id = await receber(c.a, 1);
    await aprovar(admin, c.a, id);
    await criarEvento(admin, c.a.tenantId, id);
    await despachar();

    const doOutro = await get(c.b.farm, id);
    expect(doOutro.statusCode).toBe(404);
    expect(Object.keys(doOutro.json()).sort()).toEqual(["error", "requestId"]);
    expect(doOutro.json().error).toBe("not_found");

    const forjado = await app.inject({
      method: "GET",
      url: `/prescriptions/${id}?tenantId=${c.a.tenantId}`,
      headers: { ...(await cabecalho(c.b.farm)), "x-tenant-id": c.a.tenantId, "x-role": "pharmacist" },
    });
    expect(forjado.statusCode).toBe(404);
    expect(forjado.json().error).toBe("not_found");

    expect(await erpNoGet(c.a, id)).toEqual({ name: "erp-alpha", status: "SENT", attempts: 1 }); // controle: o dono vê
  });
});
