import { decodeJwt } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { VALIDADE_DO_TOKEN, assinarToken } from "../src/auth/token.ts";
import {
  OUTRO_SEGREDO,
  PAPEL_ATENDENTE_B,
  PAPEL_FARMACEUTICO,
  SEGREDO_TESTE,
  bearer,
  chaveTeste,
  tokenAlgNone,
  tokenForjado,
  tokenValido,
} from "./fixtures/auth.ts";

// Decisão 004: tenant e papel vêm só do token verificado (HS256, exp e sub obrigatórios).
// Nenhum teste mocka a verificação: o token é assinado de verdade e o app o confere.
const apps: FastifyInstance[] = [];
const novoApp = (): FastifyInstance => {
  const app = buildApp({ jwtSecret: SEGREDO_TESTE, nodeEnv: "test", logLevel: "silent" });
  apps.push(app);
  return app;
};
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

const agora = (): number => Math.floor(Date.now() / 1000);

describe("autenticação: token recusado com 401 uniforme", () => {
  const casos: { nome: string; montar: () => Promise<Record<string, string>> }[] = [
    { nome: "sem o header Authorization", montar: async () => ({}) },
    { nome: "Authorization sem o esquema Bearer", montar: async () => ({ authorization: await tokenValido() }) },
    { nome: "Authorization com esquema Basic", montar: async () => ({ authorization: `Basic ${await tokenValido()}` }) },
    { nome: "Bearer vazio", montar: async () => ({ authorization: "Bearer " }) },
    { nome: "assinatura de outro segredo", montar: async () => bearer(await tokenForjado({ segredo: OUTRO_SEGREDO })) },
    { nome: "token expirado", montar: async () => bearer(await tokenForjado({ exp: agora() - 60 })) },
    { nome: "algoritmo none", montar: async () => bearer(tokenAlgNone()) },
    { nome: "algoritmo HS512 com o segredo certo", montar: async () => bearer(await tokenForjado({ alg: "HS512" })) },
    { nome: "token sem exp", montar: async () => bearer(await tokenForjado({ exp: null })) },
    { nome: "token sem sub", montar: async () => bearer(await tokenForjado({ sub: null })) },
    { nome: "papel inválido (admin)", montar: async () => bearer(await tokenForjado({ role: "admin" })) },
    { nome: "token sem tenantId", montar: async () => bearer(await tokenForjado({ tenantId: null })) },
  ];

  for (const caso of casos) {
    it(`devolve 401 genérico com ${caso.nome}, e o mesmo token válido passa na mesma rota`, async () => {
      const app = novoApp();

      // controle positivo: token válido na mesma rota dá 200
      const ok = await app.inject({ method: "GET", url: "/me", headers: bearer(await tokenValido()) });
      expect(ok.statusCode).toBe(200);

      const res = await app.inject({ method: "GET", url: "/me", headers: await caso.montar() });
      expect(res.statusCode).toBe(401);
      const corpo = res.json();
      expect(Object.keys(corpo).sort()).toEqual(["error", "requestId"]);
      expect(corpo.error).toBe("unauthorized");
      expect(typeof corpo.requestId).toBe("string");
      // não vaza o motivo
      expect(res.body.toLowerCase()).not.toMatch(/expir|signature|assinatura|alg|claim|sub|role|tenant/);
    });
  }

  it("devolve corpo 401 idêntico em formato para todos os motivos de recusa", async () => {
    const app = novoApp();
    const formatos = new Set<string>();
    for (const caso of casos) {
      const res = await app.inject({ method: "GET", url: "/me", headers: await caso.montar() });
      expect(res.statusCode).toBe(401);
      const { error, requestId, ...resto } = res.json();
      expect(resto).toEqual({});
      formatos.add(`${error}|${typeof requestId}`);
    }
    expect([...formatos]).toEqual(["unauthorized|string"]);
  });
});

describe("autenticação: o que /me devolve", () => {
  it("devolve exatamente userId, tenantId e role do token, e nada além", async () => {
    const app = novoApp();
    const res = await app.inject({ method: "GET", url: "/me", headers: bearer(await tokenValido()) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" });
  });

  it("devolve os dados do token de outro usuário quando o token é outro", async () => {
    const app = novoApp();
    const res = await app.inject({ method: "GET", url: "/me", headers: bearer(await tokenValido(PAPEL_ATENDENTE_B)) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId: "u-atend-b", tenantId: "tenant-b", role: "attendant" });
  });
});

describe("autenticação: tenant e papel fora do token são ignorados", () => {
  it("ignora x-tenant-id e x-role no header e continua devolvendo os do token", async () => {
    const app = novoApp();
    const token = await tokenValido();

    // controle positivo: sem os headers extras, o resultado é o do token
    const base = await app.inject({ method: "GET", url: "/me", headers: bearer(token) });
    expect(base.json()).toEqual({ userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" });

    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { ...bearer(token), "x-tenant-id": "tenant-b", "x-role": "attendant", "x-user-id": "u-atend-b" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" });
  });

  it("ignora tenantId e role na query e continua devolvendo os do token", async () => {
    const app = novoApp();
    const token = await tokenValido();
    const res = await app.inject({
      method: "GET",
      url: "/me?tenantId=tenant-b&role=attendant&userId=u-atend-b",
      headers: bearer(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" });
  });

  it("não autentica só com x-tenant-id e x-role, sem token", async () => {
    const app = novoApp();
    const res = await app.inject({
      method: "GET",
      url: "/me?tenantId=tenant-a&role=pharmacist",
      headers: { "x-tenant-id": "tenant-a", "x-role": "pharmacist" },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("autenticação: o token só vale pelo header Authorization", () => {
  it("não autentica com o token na query nem em cookie, e autentica com o mesmo token no header", async () => {
    const app = novoApp();
    const token = await tokenValido();

    // controle positivo: o mesmo token no header
    const ok = await app.inject({ method: "GET", url: "/me", headers: bearer(token) });
    expect(ok.statusCode).toBe(200);

    const naQuery = await app.inject({ method: "GET", url: `/me?token=${token}` });
    expect(naQuery.statusCode).toBe(401);

    const noCookie = await app.inject({ method: "GET", url: "/me", headers: { cookie: `token=${token}` } });
    expect(noCookie.statusCode).toBe(401);

    const noCookieAuth = await app.inject({ method: "GET", url: "/me", headers: { cookie: `authorization=Bearer ${token}` } });
    expect(noCookieAuth.statusCode).toBe(401);
  });
});

describe("autenticação: rotas públicas e inexistentes", () => {
  it("deixa /health público e devolve 200 sem token", async () => {
    const app = novoApp();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });

  it("devolve 401 para rota inexistente sem token e 404 not_found com token válido", async () => {
    const app = novoApp();

    const sem = await app.inject({ method: "GET", url: "/rota-que-nao-existe" });
    expect(sem.statusCode).toBe(401);
    expect(sem.json().error).toBe("unauthorized");

    const com = await app.inject({ method: "GET", url: "/rota-que-nao-existe", headers: bearer(await tokenValido()) });
    expect(com.statusCode).toBe(404);
    const corpo = com.json();
    expect(corpo.error).toBe("not_found");
    expect(typeof corpo.requestId).toBe("string");
    expect(Object.keys(corpo).sort()).toEqual(["error", "requestId"]);
  });

  it("devolve 401 também para método POST em rota inexistente sem token", async () => {
    const app = novoApp();
    const res = await app.inject({ method: "POST", url: "/prescriptions", payload: { qualquer: "coisa" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("autenticação: validade do token", () => {
  it("assina o token com validade de 1 hora (exp - iat === 3600)", async () => {
    expect(VALIDADE_DO_TOKEN).toBe("1h");
    const token = await assinarToken(PAPEL_FARMACEUTICO, chaveTeste);
    const { exp, iat } = decodeJwt(token); // sem verificar: só lê os claims
    expect(typeof exp).toBe("number");
    expect(typeof iat).toBe("number");
    expect(exp! - iat!).toBe(3600);

    // controle positivo: o token assinado é aceito pelo app
    const app = novoApp();
    const res = await app.inject({ method: "GET", url: "/me", headers: bearer(token) });
    expect(res.statusCode).toBe(200);
  });
});
