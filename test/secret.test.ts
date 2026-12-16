import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";

// Falha fechada: o app recusa subir com segredo ausente, curto ou de desenvolvimento fora de dev.
// Sem banco: buildApp não conecta. As variáveis do ambiente são removidas para que o fallback
// (process.env) não mascare o caso "undefined".
const SEGREDO_FORTE = "segredo-de-teste-com-mais-de-32-bytes-0123456789";
const SEGREDO_DEV = "dev-only-zeleno-jwt-secret-troque-em-producao";

let envOriginal: { JWT_SECRET?: string; NODE_ENV?: string };
beforeEach(() => {
  envOriginal = { JWT_SECRET: process.env.JWT_SECRET, NODE_ENV: process.env.NODE_ENV };
  delete process.env.JWT_SECRET;
  delete process.env.NODE_ENV;
});
afterEach(() => {
  for (const k of ["JWT_SECRET", "NODE_ENV"] as const) {
    if (envOriginal[k] === undefined) delete process.env[k];
    else process.env[k] = envOriginal[k];
  }
});

async function sobe(jwtSecret: string | undefined, nodeEnv: string | undefined): Promise<void> {
  const app = buildApp({ jwtSecret, nodeEnv, logLevel: "silent" });
  await app.close();
}

describe("segredo do JWT: recusa fraco ou ausente", () => {
  const ruins: [string, string | undefined][] = [
    ["ausente (undefined)", undefined],
    ["vazio", ""],
    ["só espaços", "   "],
    ["curto (31 bytes)", "a".repeat(31)],
  ];
  for (const [nome, valor] of ruins) {
    it(`recusa subir com segredo ${nome}, e sobe com segredo forte nas mesmas condições`, async () => {
      // controle positivo
      await expect(sobe(SEGREDO_FORTE, "production")).resolves.toBeUndefined();
      expect(() => buildApp({ jwtSecret: valor, nodeEnv: "production", logLevel: "silent" })).toThrow(/JWT_SECRET/);
    });
  }

  it("aceita segredo de exatamente 32 bytes (limite) e recusa 31", async () => {
    await expect(sobe("b".repeat(32), "production")).resolves.toBeUndefined();
    expect(() => buildApp({ jwtSecret: "b".repeat(31), nodeEnv: "production", logLevel: "silent" })).toThrow(/curto/);
  });

  it("recusa subir sem segredo nas opções e sem JWT_SECRET no ambiente", () => {
    expect(() => buildApp({ logLevel: "silent" })).toThrow(/JWT_SECRET/);
  });
});

describe("segredo do JWT: segredo de desenvolvimento só em development", () => {
  for (const nodeEnv of ["production", "test", undefined] as const) {
    it(`recusa o segredo dev-only- com NODE_ENV ${nodeEnv ?? "ausente"}, e aceita segredo forte no mesmo ambiente`, async () => {
      // controle positivo: segredo forte no mesmo ambiente
      await expect(sobe(SEGREDO_FORTE, nodeEnv)).resolves.toBeUndefined();
      expect(() => buildApp({ jwtSecret: SEGREDO_DEV, nodeEnv, logLevel: "silent" })).toThrow(/desenvolvimento/);
    });
  }

  it("aceita o segredo dev-only- somente com NODE_ENV development", async () => {
    await expect(sobe(SEGREDO_DEV, "development")).resolves.toBeUndefined();
  });

  it("recusa o segredo dev-only- com NODE_ENV Development (só o valor exato conta como dev)", () => {
    expect(() => buildApp({ jwtSecret: SEGREDO_DEV, nodeEnv: "Development", logLevel: "silent" })).toThrow(/desenvolvimento/);
  });

  it("lê JWT_SECRET e NODE_ENV do ambiente quando as opções faltam", async () => {
    process.env.JWT_SECRET = SEGREDO_DEV;
    process.env.NODE_ENV = "production";
    expect(() => buildApp({ logLevel: "silent" })).toThrow(/desenvolvimento/);
    process.env.NODE_ENV = "development";
    const app = buildApp({ logLevel: "silent" });
    await app.close();
  });

  it("a mensagem de erro não revela o valor do segredo", () => {
    let mensagem = "";
    try {
      buildApp({ jwtSecret: SEGREDO_DEV, nodeEnv: "production", logLevel: "silent" });
    } catch (e) {
      mensagem = (e as Error).message;
    }
    expect(mensagem).not.toBe("");
    expect(mensagem).not.toContain(SEGREDO_DEV);
  });
});
