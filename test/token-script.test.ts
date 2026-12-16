import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { verificarToken } from "../src/auth/token.ts";
import { URL_APP_PADRAO, urlDoBancoDeTeste } from "./fixtures/db.ts";
import { chaveTeste, SEGREDO_TESTE } from "./fixtures/auth.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";

// scripts/token.ts: imprime SÓ o token no stdout; erros no stderr. Acha o usuário com zeleno_app.
// O token nunca é impresso pelos testes.
const RAIZ = resolve(import.meta.dirname, "..");

function rodar(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ["scripts/token.ts", ...args], {
    cwd: RAIZ,
    encoding: "utf8",
    env: {
      ...process.env,
      DATABASE_URL: urlDoBancoDeTeste(process.env.DATABASE_URL ?? URL_APP_PADRAO),
      JWT_SECRET: SEGREDO_TESTE,
      NODE_ENV: "test",
      ...env,
    },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeAll(() => {
  prepararBancoDeTeste();
});

describe("script de token", () => {
  it("imprime só o token do farmacêutico do tenant-a, e o app o aceita", async () => {
    const r = rodar(["u-farm-a"]);
    expect(r.status).toBe(0);
    const linhas = r.stdout.split("\n").filter((l) => l !== "");
    expect(linhas).toHaveLength(1);
    expect(r.stdout.endsWith("\n")).toBe(true);
    expect(linhas[0]!.split(".")).toHaveLength(3);
    expect(await verificarToken(linhas[0]!, chaveTeste)).toEqual({
      userId: "u-farm-a",
      tenantId: "tenant-a",
      role: "pharmacist",
    });
  });

  it("imprime o token do atendente do tenant-b com tenant e papel do banco", async () => {
    const r = rodar(["u-atend-b"]);
    expect(r.status).toBe(0);
    const token = r.stdout.trim();
    expect(token.split(".")).toHaveLength(3);
    expect(await verificarToken(token, chaveTeste)).toEqual({
      userId: "u-atend-b",
      tenantId: "tenant-b",
      role: "attendant",
    });
  });

  it("sai com 1, stdout vazio e erro no stderr quando o usuário não existe", () => {
    const r = rodar(["u-que-nao-existe"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("usuário não encontrado");
  });

  it("sai com 2 e stdout vazio quando falta o argumento", () => {
    const r = rodar([]);
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("uso:");
  });

  it("recusa o segredo de desenvolvimento com NODE_ENV production e não imprime token", () => {
    const segredoDev = "dev-only-zeleno-jwt-secret-troque-em-producao";

    // controle positivo: o mesmo segredo, em development, funciona
    const ok = rodar(["u-farm-a"], { JWT_SECRET: segredoDev, NODE_ENV: "development" });
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim().split(".")).toHaveLength(3);

    const r = rodar(["u-farm-a"], { JWT_SECRET: segredoDev, NODE_ENV: "production" });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("recusando subir");
  });

  it("recusa segredo vazio e não imprime token", () => {
    const r = rodar(["u-farm-a"], { JWT_SECRET: "" });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
  });
});
