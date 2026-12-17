import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import type { Auth } from "../src/auth/tipos.ts";
import { ErpAlpha, montarPedidoAlpha } from "../src/erp/erp-alpha.ts";
import { ErpBeta } from "../src/erp/erp-beta.ts";
import { ErpGamma, montarPedidoGamma, type PedidoGamma } from "../src/erp/erp-gamma.ts";
import { getErpAdapter } from "../src/erp/registry.ts";
import type { ReceitaParaErp } from "../src/erp/types.ts";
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

// erp-gamma: adaptador novo em src/erp/ + uma linha no registry, nada em src/prescriptions/
// (AGENTS.md "ERP novo", docs/decisoes/002). Os valores esperados saem de test/fixtures,
// escritos campo a campo; nunca comparamos montarPedidoGamma com ele mesmo.

const receita = (n: 1 | 2): ReceitaParaErp => ({ prescriptionId: randomUUID(), dados: lerExemplo(n).json });

// Pedido esperado do exemplo 2 (fictício): literais onde o gamma transforma o dado,
// leitura direta da fixture onde ele só copia.
function esperadoExemplo2(pedidoId: string): PedidoGamma {
  const d = lerExemplo(2).json;
  const f = d.formulas[0];
  const ativo = (i: number, dose: string, qsp: boolean) => ({ ativo: f.components[i].name, dose, qsp });
  return {
    pedidoId,
    emissao: "2026-12-07",
    cliente: { nome: d.patient.name, cpf: "98765432111", nascimento: d.patient.birthDate },
    prescritor: { nome: d.prescriber.name, registro: "CRM-RJ 000456" },
    formulas: [
      {
        nome: f.name,
        via: "oral",
        quantidade: f.quantity,
        modoDeUso: f.posology,
        ativos: [ativo(0, "300 mg", false), ativo(1, "200 mg", false), ativo(2, "15 mg", false), ativo(3, "1 dose (2 cápsulas)", true)],
      },
    ],
  };
}

describe("formato do pedido do erp-gamma", () => {
  it("monta o pedido do exemplo 2 com CPF só em dígitos, registro CRM-UF número e dose valor unidade", () => {
    const r = receita(2);
    expect(r.dados.patient.cpf).not.toBe("98765432111"); // controle: na fixture o CPF vem formatado
    expect(montarPedidoGamma(r)).toStrictEqual(esperadoExemplo2(r.prescriptionId));
  });

  it("gera uma fórmula por fórmula da receita, na ordem, com as doses do exemplo 1", () => {
    const r = receita(1);
    const d = lerExemplo(1).json;
    const pedido = montarPedidoGamma(r);

    expect(pedido.prescritor.registro).toBe("CRM-SP 000123");
    expect(pedido.emissao).toBe("2026-12-07");
    expect(pedido.formulas.map((f) => [f.nome, f.via])).toEqual([
      [d.formulas[0].name, "oral"],
      [d.formulas[1].name, "topical"],
    ]);
    expect(pedido.formulas.map((f) => f.ativos.map((a) => [a.dose, a.qsp]))).toEqual([
      [["2.5 mg", false], ["5 mg", false], ["15 mg", false], ["1 cápsula", true]],
      [["5 %", false], ["10 %", false], ["100 mL", true]],
    ]);
  });

  it("não inclui campos que o erp-gamma não conhece, como as observações do farmacêutico e a especialidade", () => {
    const r = receita(2);
    expect(r.dados.pharmacistNotes).toBeDefined(); // controle: o exemplo 2 tem o campo
    expect(r.dados.prescriber.specialty).toBeDefined(); // controle: e a especialidade
    const pedido = montarPedidoGamma(r);

    expect(Object.keys(pedido).sort()).toEqual(["cliente", "emissao", "formulas", "pedidoId", "prescritor"]);
    expect(Object.keys(pedido.cliente).sort()).toEqual(["cpf", "nascimento", "nome"]);
    expect(Object.keys(pedido.prescritor).sort()).toEqual(["nome", "registro"]);
    expect(Object.keys(pedido.formulas[0]!).sort()).toEqual(["ativos", "modoDeUso", "nome", "quantidade", "via"]);
    expect(JSON.stringify(pedido).includes(r.dados.pharmacistNotes!)).toBe(false);
    expect(JSON.stringify(pedido).includes(r.dados.prescriber.specialty!)).toBe(false);
  });
});

describe("idempotência do erp-gamma", () => {
  it("ignora o segundo envio com a mesma chave, resolvendo como sucesso e mantendo o primeiro pedido", async () => {
    const erp = new ErpGamma();
    const primeira = receita(2);
    const chave = randomUUID();

    await erp.send(primeira, chave);
    await expect(erp.send(receita(1), chave)).resolves.toBeUndefined();

    expect([...erp.recebidos.entries()]).toEqual([[chave, esperadoExemplo2(primeira.prescriptionId)]]);
  });

  it("grava outro pedido quando a chave é diferente, mesmo com a mesma receita", async () => {
    const erp = new ErpGamma();
    const r = receita(2);
    const [k1, k2] = [randomUUID(), randomUUID()];

    await erp.send(r, k1);
    await erp.send(r, k2);

    expect([...erp.recebidos.entries()]).toEqual([
      [k1, esperadoExemplo2(r.prescriptionId)],
      [k2, esperadoExemplo2(r.prescriptionId)],
    ]);
  });
});

describe("registry com o erp-gamma", () => {
  it("resolve erp-gamma para o ErpGamma, sempre a mesma instância", () => {
    const adaptador = getErpAdapter("erp-gamma");
    expect(adaptador).toBeInstanceOf(ErpGamma);
    expect(adaptador!.name).toBe("erp-gamma");
    expect(getErpAdapter("erp-gamma")).toBe(adaptador);
  });

  it.each([
    { nome: "erp-alpha", classe: ErpAlpha },
    { nome: "erp-beta", classe: ErpBeta },
  ])("continua resolvendo $nome para o seu adaptador", ({ nome, classe }) => {
    const adaptador = getErpAdapter(nome);
    expect(adaptador).toBeInstanceOf(classe);
    expect(adaptador!.name).toBe(nome);
  });
});

// Fluxo pelo worker, com o registry real e o pool zeleno_app (igual a fluxo-erp.test.ts).
// O tenant B é trocado para erp-gamma no beforeEach e devolvido ao erp-beta no afterEach.
describe("da aprovação gravada até o erp-gamma", () => {
  let pool: pg.Pool;
  let admin: pg.Pool;
  let c: Cenario;
  let app: FastifyInstance;

  const alpha = getErpAdapter("erp-alpha") as ErpAlpha;
  const beta = getErpAdapter("erp-beta") as ErpBeta;
  const gamma = () => getErpAdapter("erp-gamma") as ErpGamma;

  beforeAll(() => {
    prepararBancoDeTeste();
    pool = criarPoolApp();
    admin = criarPoolAdmin();
  });
  beforeEach(async () => {
    c = await criarCenario(admin); // A fica no erp-alpha do cenário
    await definirErp(admin, c.b.tenantId, "erp-gamma");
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
    await definirErp(admin, c.b.tenantId, "erp-beta");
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

  async function erpNoGet(auth: Auth, id: string): Promise<unknown> {
    const res = await app.inject({ method: "GET", url: `/prescriptions/${id}`, headers: await cabecalho(auth) });
    expect(res.statusCode).toBe(200);
    return res.json().erp;
  }

  const pedidosAlphaDe = (id: string) => [...alpha.recebidos].filter(([, p]) => p.referencia === id);
  const pedidosBetaDe = (id: string) => [...beta.recebidos].filter(([, p]) => p.order.externalId === id);
  const pedidosGammaDe = (id: string) => [...gamma().recebidos].filter(([, p]) => p.pedidoId === id);
  // Rodada do worker só nos tenants do cenário: não toca em eventos de outra rodada de testes no mesmo banco.
  const despachar = () => dispatchOnce(pool, logEspiao().log, getErpAdapter, { soTenants: [c.a.tenantId, c.b.tenantId] });

  it("entrega a receita da farmácia B só ao erp-gamma, no formato dele, e a da farmácia A continua só no erp-alpha", async () => {
    const idA = await receber(c.a, 1);
    const idB = await receber(c.b, 2);
    await aprovar(admin, c.a, idA);
    await aprovar(admin, c.b, idB);
    const eventoA = await criarEvento(admin, c.a.tenantId, idA);
    const eventoB = await criarEvento(admin, c.b.tenantId, idB);
    expect(await erpNoGet(c.b.farm, idB)).toEqual({ name: "erp-gamma", status: "PENDING", attempts: 0 });

    await despachar();

    expect(pedidosGammaDe(idB)).toEqual([[eventoB, esperadoExemplo2(idB)]]);
    expect(pedidosAlphaDe(idB)).toEqual([]);
    expect(pedidosBetaDe(idB)).toEqual([]);
    expect(await lerEvento(admin, eventoB)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(await erpNoGet(c.b.farm, idB)).toEqual({ name: "erp-gamma", status: "SENT", attempts: 1 });

    // controle: a farmácia A, no erp-alpha, não é afetada pela troca do B
    expect(pedidosAlphaDe(idA)).toEqual([[eventoA, montarPedidoAlpha({ prescriptionId: idA, dados: lerExemplo(1).json })]]);
    expect(pedidosGammaDe(idA)).toEqual([]);
    expect(pedidosBetaDe(idA)).toEqual([]);
    expect(await lerEvento(admin, eventoA)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(await erpNoGet(c.a.farm, idA)).toEqual({ name: "erp-alpha", status: "SENT", attempts: 1 });
  });
});
