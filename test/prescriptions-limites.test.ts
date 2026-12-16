import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { PrescriptionExtractor } from "../src/prescriptions/extractor.ts";
import { LIMITE_PAGINAS, LIMITE_TEXTO } from "../src/prescriptions/routes.ts";
import { SEGREDO_TESTE } from "./fixtures/auth.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import { pdfComPaginas } from "./fixtures/pdf-minimo.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import {
  cabecalho,
  capturaDeLog,
  contar,
  criarCenario,
  lerExemplo,
  limparCenario,
  multipartPdf,
  type Cenario,
} from "./fixtures/receitas.ts";

// Limites de entrada: páginas, texto do PDF, tamanho do PDF e do JSON. Nada mockado além do extrator
// (falso, só para contar chamadas). Cada caso confere que nada é gravado e tem controle positivo.
let pool: pg.Pool;
let admin: pg.Pool;
let c: Cenario;
const apps: FastifyInstance[] = [];

beforeAll(() => {
  prepararBancoDeTeste();
  pool = criarPoolApp();
  admin = criarPoolAdmin();
});
beforeEach(async () => {
  c = await criarCenario(admin);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await limparCenario(admin, c);
});
afterAll(async () => {
  await pool.end();
  await admin.end();
});

function extratorContador() {
  const estado = { chamadas: 0 };
  const extractor: PrescriptionExtractor = {
    extract: async () => {
      estado.chamadas++;
      return structuredClone(lerExemplo(1).json);
    },
  };
  return { estado, extractor };
}

function novoApp(extractor: PrescriptionExtractor, captura?: ReturnType<typeof capturaDeLog>): FastifyInstance {
  const app = buildApp({
    pool,
    jwtSecret: SEGREDO_TESTE,
    nodeEnv: "test",
    logLevel: captura ? "info" : "silent",
    ...(captura ? { logStream: captura.stream } : {}),
    extractor,
  });
  apps.push(app);
  return app;
}

async function enviarPdf(app: FastifyInstance, pdf: Buffer) {
  const m = multipartPdf(pdf);
  return app.inject({ method: "POST", url: "/prescriptions", headers: { ...(await cabecalho(c.a.farm)), ...m.headers }, payload: m.payload });
}

async function enviarJson(app: FastifyInstance, corpo: string) {
  return app.inject({
    method: "POST",
    url: "/prescriptions",
    headers: { ...(await cabecalho(c.a.farm)), "content-type": "application/json" },
    payload: corpo,
  });
}

const nReceitas = () => contar(admin, "prescriptions", c.a.tenantId);
const paginas = (n: number) => Array.from({ length: n }, (_, i) => [`Pagina ${i + 1} da receita ficticia`]);

describe("limite de páginas do PDF", () => {
  it("recusa PDF com 21 páginas sem chamar o extrator, e aceita o de 20 páginas", async () => {
    expect(LIMITE_PAGINAS).toBe(20);
    const { estado, extractor } = extratorContador();
    const app = novoApp(extractor);

    const de21 = await enviarPdf(app, pdfComPaginas(paginas(21)));
    expect(de21.statusCode).toBe(422);
    expect(de21.json().error).toBe("invalid_file");
    expect(de21.json().message).toBe("O PDF excede o limite de 20 páginas");
    expect(estado.chamadas).toBe(0);
    expect(await nReceitas()).toBe(0);

    // controle positivo: 20 páginas passam pelo parse, chegam ao extrator e são gravadas
    const de20 = await enviarPdf(app, pdfComPaginas(paginas(20)));
    expect(de20.statusCode).toBe(201);
    expect(estado.chamadas).toBe(1);
    expect(await nReceitas()).toBe(1);
  });
});

describe("limite de texto do PDF", () => {
  it("recusa PDF válido com mais de 20000 caracteres de texto, e segue aceitando o PDF real do exemplo 1", async () => {
    const { estado, extractor } = extratorContador();
    const app = novoApp(extractor);
    // 10 páginas (dentro do limite de páginas) x 50 linhas x 45 caracteres = 22500 caracteres de texto
    const grande = pdfComPaginas(Array.from({ length: 10 }, () => Array.from({ length: 50 }, () => "x".repeat(45))));

    const res = await enviarPdf(app, grande);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_file");
    expect(res.json().message).toBe(`O texto do PDF excede o limite de ${LIMITE_TEXTO} caracteres`);
    expect(estado.chamadas).toBe(0);
    expect(await nReceitas()).toBe(0);

    // controle positivo: o PDF real do exemplo 1 continua 201
    const ok = await enviarPdf(app, lerExemplo(1).pdf);
    expect(ok.statusCode).toBe(201);
    expect(await nReceitas()).toBe(1);
  });
});

describe("limite de 5 MB do PDF", () => {
  it("recusa PDF acima de 5 MB com a mensagem do limite de tamanho, não a de leitura", async () => {
    const { estado, extractor } = extratorContador();
    const app = novoApp(extractor);
    const grande = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024 + 1024, 0x20)]);

    const res = await enviarPdf(app, grande);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_file");
    expect(res.json().message).toBe("O PDF excede o limite de 5 MB");
    expect(estado.chamadas).toBe(0);
    expect(await nReceitas()).toBe(0);

    expect((await enviarPdf(app, lerExemplo(2).pdf)).statusCode).toBe(201); // controle
  });
});

describe("limite do corpo JSON (bodyLimit de 128 KB)", () => {
  it("responde 413 genérico a um JSON de 200 KB, sem eco da sentinela, sem log dela e sem gravar", async () => {
    const SENTINELA = "SENTINELA_NAO_ECOAR_413";
    const captura = capturaDeLog();
    const { extractor } = extratorContador();
    const app = novoApp(extractor, captura);

    const res = await enviarJson(app, JSON.stringify({ text: `${SENTINELA}${"a".repeat(200 * 1024)}` }));
    expect(res.statusCode).toBe(413);
    expect(Object.keys(res.json()).sort()).toEqual(["error", "requestId"]);
    expect(res.body).not.toContain(SENTINELA);
    expect(captura.json().some((l) => l.msg === "request completed" && l.res.statusCode === 413)).toBe(true); // controle: logou
    expect(captura.tudo()).not.toContain(SENTINELA);
    expect(await nReceitas()).toBe(0);

    expect((await enviarJson(app, JSON.stringify({ text: lerExemplo(1).txt }))).statusCode).toBe(201); // controle
  });

  it("barra pelo Zod (422 invalid_body) um JSON de ~100 KB com text acima de 20000 caracteres", async () => {
    const { extractor } = extratorContador();
    const app = novoApp(extractor);
    const res = await enviarJson(app, JSON.stringify({ text: "a".repeat(100 * 1024) }));
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_body");
    expect(res.json().campos).toEqual(["text"]);
    expect(await nReceitas()).toBe(0);

    expect((await enviarJson(app, JSON.stringify({ text: lerExemplo(1).txt }))).statusCode).toBe(201); // controle
  });
});

describe("PDF corrompido não escreve fora do log estruturado", () => {
  it("responde 422 invalid_file e não escreve em stderr, console.warn nem console.log", async () => {
    const { extractor } = extratorContador();
    const app = novoApp(extractor);
    const stderr = vi.spyOn(process.stderr, "write");
    const aviso = vi.spyOn(console, "warn");
    const log = vi.spyOn(console, "log");
    const ruim = Buffer.from("%PDF-1.4\nlixo sem estrutura nenhuma");

    let res;
    try {
      res = await enviarPdf(app, ruim);
    } finally {
      const chamadas = { stderr: stderr.mock.calls.length, warn: aviso.mock.calls.length, log: log.mock.calls.length };
      stderr.mockRestore();
      aviso.mockRestore();
      log.mockRestore();
      expect(chamadas).toEqual({ stderr: 0, warn: 0, log: 0 });
    }
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_file");
    expect(await nReceitas()).toBe(0);

    expect((await enviarPdf(app, lerExemplo(1).pdf)).statusCode).toBe(201); // controle
  });
});
