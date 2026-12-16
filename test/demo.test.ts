import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { SEGREDO_TESTE } from "./fixtures/auth.ts";

// A demo assina tokens de farmacêutico e aprova receitas: tem de se recusar fora de desenvolvimento.
describe("npm run demo: trava de ambiente", () => {
  it.each([
    { nome: "NODE_ENV=production", env: { NODE_ENV: "production", DEMO_URL: "http://127.0.0.1:1" } },
    { nome: "NODE_ENV=test", env: { NODE_ENV: "test", DEMO_URL: "http://127.0.0.1:1" } },
    { nome: "DEMO_URL fora da máquina", env: { NODE_ENV: "development", DEMO_URL: "https://api.exemplo.invalid" } },
  ])("recusa rodar com $nome", ({ env }) => {
    const r = spawnSync(process.execPath, ["scripts/demo.ts"], {
      env: { ...process.env, JWT_SECRET: SEGREDO_TESTE, ...env },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("só roda com NODE_ENV=development");
    expect(r.stdout).toBe("");
  });
});
