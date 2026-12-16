import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { withTenant } from "../src/db/withTenant.ts";
import { TENANT_A, criarPoolAdmin, criarPoolApp, limparReceitas } from "./fixtures/db.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import { SEGREDO_TESTE, bearer, tokenValido } from "./fixtures/auth.ts";

// Decisão 005: log só com IDs. Nunca token, nome, corpo, texto da receita nem detail do Postgres.
// O log é capturado de verdade (logStream) e a saída inteira é inspecionada.
let pool: pg.Pool;
let admin: pg.Pool;
const criadas: string[] = [];
const apps: FastifyInstance[] = [];

beforeAll(() => {
  prepararBancoDeTeste();
  pool = criarPoolApp();
  admin = criarPoolAdmin();
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await limparReceitas(admin, criadas);
});
afterAll(async () => {
  await pool.end();
  await admin.end();
});

function capturaDeLog() {
  const linhas: string[] = [];
  let resto = "";
  const stream = new Writable({
    write(chunk, _enc, cb) {
      resto += chunk.toString();
      const partes = resto.split("\n");
      resto = partes.pop() ?? "";
      linhas.push(...partes.filter((l) => l.trim() !== ""));
      cb();
    },
  });
  return {
    stream,
    linhas,
    tudo: () => linhas.join("\n"),
    json: () => linhas.map((l) => JSON.parse(l) as Record<string, any>),
  };
}

function novoApp(captura: ReturnType<typeof capturaDeLog>): FastifyInstance {
  const app = buildApp({ pool, jwtSecret: SEGREDO_TESTE, nodeEnv: "test", logLevel: "info", logStream: captura.stream });
  apps.push(app);
  return app;
}

describe("logs: requisição concluída só com IDs", () => {
  it("registra método, rota, requestId, tenantId, userId, status e tempo, sem token, headers nem query", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const token = await tokenValido();

    const res = await app.inject({
      method: "GET",
      url: "/me?segredo=NAO_DEVE_APARECER",
      headers: { ...bearer(token), "x-tenant-id": "tenant-b", "x-role": "attendant" },
    });
    expect(res.statusCode).toBe(200);

    const concluida = captura.json().find((l) => l.msg === "request completed");
    expect(concluida).toBeDefined(); // controle positivo: o log não está vazio
    expect(concluida!.res).toEqual({ statusCode: 200 });
    expect(typeof concluida!.responseTime).toBe("number");

    const saida = captura.tudo();
    expect(saida).not.toContain(token);
    expect(saida).not.toContain(token.split(".")[1]!); // nem o payload do token
    expect(saida).not.toContain("NAO_DEVE_APARECER");
    expect(saida.toLowerCase()).not.toContain("authorization");
    expect(saida.toLowerCase()).not.toContain("bearer");
    expect(saida.toLowerCase()).not.toContain("x-tenant-id");
    expect(saida).not.toContain("/me?");
  });

  it("relaciona a requisição concluída a método, rota, requestId, tenantId e userId", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const res = await app.inject({ method: "GET", url: "/me", headers: bearer(await tokenValido()) });
    expect(res.statusCode).toBe(200);

    const concluida = captura.json().find((l) => l.msg === "request completed");
    expect(concluida).toBeDefined();
    expect(concluida!.req).toEqual({
      method: "GET",
      route: "/me",
      requestId: expect.any(String),
      tenantId: "tenant-a",
      userId: "u-farm-a",
    });
  });

  it("não registra o token nem o header quando a autenticação é recusada", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const tokenRuim = `${await tokenValido()}adulterado`;

    const res = await app.inject({
      method: "GET",
      url: "/me?segredo=NAO_DEVE_APARECER",
      headers: bearer(tokenRuim),
    });
    expect(res.statusCode).toBe(401);

    // controle positivo: a recusa foi logada
    expect(captura.json().some((l) => l.msg === "autenticação recusada")).toBe(true);
    const saida = captura.tudo();
    expect(saida).not.toContain(tokenRuim);
    expect(saida).not.toContain("NAO_DEVE_APARECER");
    expect(saida.toLowerCase()).not.toContain("bearer");
  });
});

describe("logs e erros: nada do Postgres nem de exceções vaza", () => {
  it("responde 409 conflict sem texto do pg e loga só code e constraint, sem detail nem valores", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const SENTINELA = "SENTINELA_NAO_LOGAR_123";

    // O Postgres omite o detail em tabelas com RLS; por isso a rota usa uma tabela temporária
    // (real, só da transação) para que o erro do pg traga o detail com o valor sentinela.
    const violarUnique = (client: pg.PoolClient) =>
      client.query("CREATE TEMP TABLE teste_tabela (v text PRIMARY KEY) ON COMMIT DROP").then(async () => {
        await client.query("INSERT INTO teste_tabela (v) VALUES ($1)", [SENTINELA]);
        await client.query("INSERT INTO teste_tabela (v) VALUES ($1)", [SENTINELA]);
      });

    app.get("/teste/erro-pg", async (request) => {
      await withTenant(request.server.db, request.auth!.tenantId, violarUnique);
      return { ok: true };
    });
    await app.ready();

    // controle positivo: o erro vem mesmo do Postgres e traz o sentinela no detail (prova que o teste enxerga o vazamento)
    let erroReal: { code?: string; detail?: string; constraint?: string } = {};
    try {
      await withTenant(pool, TENANT_A, violarUnique);
    } catch (e) {
      erroReal = e as typeof erroReal;
    }
    expect(erroReal.code).toBe("23505");
    expect(erroReal.detail).toContain(SENTINELA);

    const res = await app.inject({ method: "GET", url: "/teste/erro-pg", headers: bearer(await tokenValido()) });
    expect(res.statusCode).toBe(409);
    const corpo = res.json();
    expect(Object.keys(corpo).sort()).toEqual(["error", "requestId"]);
    expect(corpo.error).toBe("conflict");
    expect(res.body).not.toContain(SENTINELA);
    expect(res.body).not.toMatch(/duplicate|already exists|violates|Key \(/i);

    const linhaDeErro = captura.json().find((l) => l.msg === "erro na requisição");
    expect(linhaDeErro).toBeDefined();
    expect(linhaDeErro!.err.code).toBe("23505");
    expect(typeof linhaDeErro!.err.constraint).toBe("string");
    expect(linhaDeErro!.err.constraint.length).toBeGreaterThan(0);

    const saida = captura.tudo();
    expect(saida).not.toContain(SENTINELA);
    expect(saida).not.toMatch(/already exists|duplicate key|Key \(|detail/i);
  });

  it("responde 409 e loga o code 23503 em violação de chave estrangeira, sem detail", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const SENTINELA = "SENTINELA_NAO_LOGAR_FK_456";
    const receitaInexistente = "00000000-0000-4000-8000-000000000999";

    app.get("/teste/erro-fk", async (request) =>
      withTenant(request.server.db, request.auth!.tenantId, async (client) => {
        await client.query("INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, $3)", [
          request.auth!.tenantId,
          receitaInexistente,
          SENTINELA,
        ]);
        return { ok: true };
      }),
    );
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/teste/erro-fk", headers: bearer(await tokenValido()) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("conflict");
    expect(res.body).not.toContain(receitaInexistente);

    const linhaDeErro = captura.json().find((l) => l.msg === "erro na requisição");
    expect(linhaDeErro!.err.code).toBe("23503");
    expect(typeof linhaDeErro!.err.constraint).toBe("string");
    const saida = captura.tudo();
    expect(saida).not.toContain(receitaInexistente);
    expect(saida).not.toContain(SENTINELA);
    expect(saida).not.toMatch(/is not present|violates|Key \(/i);
  });

  it("responde 500 internal_error para erro comum, sem a mensagem na resposta nem no log", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);

    app.get("/teste/ok", async () => ({ ok: true }));
    app.get("/teste/erro-comum", async () => {
      throw new Error("MENSAGEM_SECRETA_XYZ");
    });
    await app.ready();
    const headers = bearer(await tokenValido());

    // controle positivo: a rota de teste sem erro responde 200
    expect((await app.inject({ method: "GET", url: "/teste/ok", headers })).statusCode).toBe(200);

    const res = await app.inject({ method: "GET", url: "/teste/erro-comum", headers });
    expect(res.statusCode).toBe(500);
    const corpo = res.json();
    expect(Object.keys(corpo).sort()).toEqual(["error", "requestId"]);
    expect(corpo.error).toBe("internal_error");
    expect(res.body).not.toContain("MENSAGEM_SECRETA_XYZ");

    // controle positivo: o erro foi logado (só o tipo)
    const linhaDeErro = captura.json().find((l) => l.msg === "erro na requisição");
    expect(linhaDeErro).toBeDefined();
    expect(linhaDeErro!.err.type).toBe("Error");
    expect(captura.tudo()).not.toContain("MENSAGEM_SECRETA_XYZ");
    expect(captura.tudo()).not.toContain("stack");
  });
});

describe("logs: corpo da requisição", () => {
  it("não registra o corpo do POST no log, e a rota recebe o corpo normalmente", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);

    app.post("/teste/eco", async (request) => ({ recebeu: Object.keys(request.body as object) }));
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/teste/eco",
      headers: bearer(await tokenValido()),
      payload: { nome: "NOME_FICTICIO_NAO_LOGAR" },
    });
    // controle positivo: o corpo chegou à rota e a requisição foi logada
    expect(res.statusCode).toBe(200);
    expect(res.json().recebeu).toEqual(["nome"]);
    expect(captura.json().some((l) => l.msg === "request completed")).toBe(true);

    expect(captura.tudo()).not.toContain("NOME_FICTICIO_NAO_LOGAR");
  });

  it("não registra o corpo quando a requisição é recusada por falta de token", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    app.post("/teste/eco", async () => ({ ok: true }));
    await app.ready();

    const res = await app.inject({ method: "POST", url: "/teste/eco", payload: { nome: "NOME_FICTICIO_NAO_LOGAR" } });
    expect(res.statusCode).toBe(401);
    expect(captura.json().length).toBeGreaterThan(0);
    expect(captura.tudo()).not.toContain("NOME_FICTICIO_NAO_LOGAR");
  });
});
