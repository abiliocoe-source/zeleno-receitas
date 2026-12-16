import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { MockExtractor, type PrescriptionExtractor } from "../src/prescriptions/extractor.ts";
import { carregarCatalogo } from "../src/prescriptions/mock-catalog.ts";
import { SEGREDO_TESTE } from "./fixtures/auth.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import {
  PASTA_FIXTURES,
  cabecalho,
  capturaDeLog,
  contar,
  criarCenario,
  limparCenario,
  lerExemplo,
  multipartPdf,
  type Cenario,
} from "./fixtures/receitas.ts";

// Decisão 005: log só com IDs; a resposta de erro não ecoa o que o cliente enviou.
// O log é capturado de verdade (logStream, nível info) e a saída inteira é inspecionada.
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
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await limparCenario(admin, c);
});
afterAll(async () => {
  await pool.end();
  await admin.end();
});

const extratorReal = (): PrescriptionExtractor => new MockExtractor(carregarCatalogo(PASTA_FIXTURES));

function novoApp(captura: ReturnType<typeof capturaDeLog>, extractor: PrescriptionExtractor = extratorReal()): FastifyInstance {
  const app = buildApp({ pool, jwtSecret: SEGREDO_TESTE, nodeEnv: "test", logLevel: "info", logStream: captura.stream, extractor });
  apps.push(app);
  return app;
}

const postJson = async (app: FastifyInstance, auth: Cenario["a"]["farm"], payload: unknown) =>
  app.inject({ method: "POST", url: "/prescriptions", headers: await cabecalho(auth), payload: payload as object });

const SENTINELAS = [
  "João Carlos Silva",
  "123.456.789-00",
  "14/05/1988",
  "1988-05-14",
  "Maria Fernanda",
  "987.654.321-11",
  "Minoxidil",
  "Marina Costa",
  "Carlos Eduardo Lima",
];

describe("logs das rotas de receita: só IDs", () => {
  it("não registra paciente, CPF, nascimento, prescritor, fórmulas nem trechos do texto, e registra só IDs", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const ex1 = lerExemplo(1);
    const ex2 = lerExemplo(2);
    const respostas: { statusCode: number; json: () => any }[] = [];

    respostas.push(await postJson(app, c.a.atend, { text: ex1.txt })); // 201
    respostas.push(await postJson(app, c.a.farm, { text: ex2.txt })); // 201
    const m = multipartPdf(ex1.pdf);
    respostas.push(
      await app.inject({ method: "POST", url: "/prescriptions", headers: { ...(await cabecalho(c.a.farm)), ...m.headers }, payload: m.payload }),
    ); // 201
    respostas.push(await postJson(app, c.a.farm, { text: `Paciente João Carlos Silva, CPF 123.456.789-00, CRM-MG 999999` })); // 422 não reconhecida
    respostas.push(await postJson(app, c.a.farm, { text: ex1.txt, patient: "João Carlos Silva" })); // 422 corpo
    const pdfRuim = multipartPdf(Buffer.from("%PDF-1.4\nMinoxidil João Carlos Silva"));
    respostas.push(
      await app.inject({ method: "POST", url: "/prescriptions", headers: { ...(await cabecalho(c.a.farm)), ...pdfRuim.headers }, payload: pdfRuim.payload }),
    ); // 422 arquivo
    const fantasma = { userId: "u-fantasma", tenantId: c.a.tenantId, role: "attendant" as const };
    respostas.push(await postJson(app, fantasma, { text: ex2.txt })); // 409
    const idCriada = respostas[0]!.json().id as string;
    respostas.push(await app.inject({ method: "GET", url: `/prescriptions/${idCriada}`, headers: await cabecalho(c.a.farm) })); // 200

    expect(respostas.map((r) => r.statusCode)).toEqual([201, 201, 201, 422, 422, 422, 409, 200]);

    // Controle positivo: uma linha "request completed" por requisição, com IDs e status.
    const concluidas = captura.json().filter((l) => l.msg === "request completed");
    expect(concluidas).toHaveLength(respostas.length);
    for (const l of concluidas) {
      expect(l.req.requestId).toEqual(expect.any(String));
      expect(l.req.tenantId).toBe(c.a.tenantId);
      expect(l.req.userId).toEqual(expect.any(String));
      expect(l.req.route).toMatch(/^\/prescriptions(\/:id)?$/);
      expect(l.res.statusCode).toEqual(expect.any(Number));
    }
    expect(concluidas.filter((l) => l.req.route === "/prescriptions").map((l) => l.res.statusCode)).toEqual([201, 201, 201, 422, 422, 422, 409]);
    expect(concluidas.at(-1)!.req.route).toBe("/prescriptions/:id");
    // as recusas e o 409 também foram logadas (só tipo/código), e a linha traz o mesmo requestId da resposta
    expect(captura.json().filter((l) => l.msg === "erro na requisição").length).toBe(4);
    expect(concluidas.map((l) => l.req.requestId)).toContain(respostas[3]!.json().requestId);

    const saida = captura.tudo();
    for (const s of SENTINELAS) expect(saida).not.toContain(s);
    // nenhuma linha do texto das receitas (nem de rótulos do PDF/texto) aparece
    for (const linha of [...ex1.txt.split("\n"), ...ex2.txt.split("\n")]) {
      if (linha.trim().length >= 10) expect(saida).not.toContain(linha.trim());
    }
    for (const palavra of ["posology", "birthDate", "cpf", "Posologia", "Biotina"]) expect(saida).not.toContain(palavra);
  });
});

describe("respostas de erro não ecoam o que o cliente enviou", () => {
  const SENTINELA = "SENTINELA_NAO_ECOAR_777";

  async function conferirSemEco(captura: ReturnType<typeof capturaDeLog>, res: { body: string }) {
    expect(res.body).not.toContain(SENTINELA);
    expect(captura.tudo()).not.toContain(SENTINELA);
  }

  it("não ecoa o texto enviado quando a receita não é reconhecida", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const res = await postJson(app, c.a.farm, { text: `${SENTINELA} CRM-MG 999999` });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("unrecognized_prescription");
    await conferirSemEco(captura, res);
    expect(captura.json().some((l) => l.msg === "request completed")).toBe(true); // controle: houve log

    expect((await postJson(app, c.a.farm, { text: lerExemplo(1).txt })).statusCode).toBe(201); // controle positivo
  });

  it("não ecoa o valor de um campo extra do corpo (só o caminho do campo)", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const res = await postJson(app, c.a.farm, { text: lerExemplo(1).txt, extra: SENTINELA });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_body");
    expect(res.json().campos).toEqual(["(campo desconhecido)"]);
    await conferirSemEco(captura, res);

    expect((await postJson(app, c.a.farm, { text: lerExemplo(1).txt })).statusCode).toBe(201);
  });

  it("não ecoa o valor inválido devolvido pelo extrator; campos traz só caminhos", async () => {
    const captura = capturaDeLog();
    const json = lerExemplo(1).json;
    const extratorMau: PrescriptionExtractor = {
      extract: async () => ({ ...structuredClone(json), patient: { ...json.patient, name: 12345, birthDate: SENTINELA } }),
    };
    const res = await postJson(novoApp(captura, extratorMau), c.a.farm, { text: lerExemplo(1).txt });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_extraction");
    expect(res.json().campos.sort()).toEqual(["patient.birthDate", "patient.name"]);
    await conferirSemEco(captura, res);
    expect(await contar(admin, "prescriptions", c.a.tenantId)).toBe(0);

    expect((await postJson(novoApp(captura), c.a.farm, { text: lerExemplo(1).txt })).statusCode).toBe(201); // controle
  });

  it("não ecoa o NOME de um campo extra inventado pelo cliente ou pelo extrator", async () => {
    const captura = capturaDeLog();
    const app = novoApp(captura);
    const noCorpo = await postJson(app, c.a.farm, { text: lerExemplo(1).txt, [SENTINELA]: 1 });
    expect(noCorpo.statusCode).toBe(422);
    await conferirSemEco(captura, noCorpo);

    const json = lerExemplo(1).json;
    const extratorMau: PrescriptionExtractor = { extract: async () => ({ ...structuredClone(json), [SENTINELA]: "x" }) };
    const naExtracao = await postJson(novoApp(captura, extratorMau), c.a.farm, { text: lerExemplo(1).txt });
    expect(naExtracao.statusCode).toBe(422);
    await conferirSemEco(captura, naExtracao);
  });

  it("responde 500 internal_error sem a mensagem de uma falha inesperada do extrator, sem gravar e sem logar a mensagem", async () => {
    const captura = capturaDeLog();
    const extratorQuebrado: PrescriptionExtractor = {
      extract: async () => {
        throw new Error("MENSAGEM_SECRETA_XYZ");
      },
    };
    const res = await postJson(novoApp(captura, extratorQuebrado), c.a.farm, { text: lerExemplo(1).txt });
    expect(res.statusCode).toBe(500);
    expect(Object.keys(res.json()).sort()).toEqual(["error", "requestId"]);
    expect(res.json().error).toBe("internal_error");
    expect(res.body).not.toContain("MENSAGEM_SECRETA_XYZ");
    expect(await contar(admin, "prescriptions", c.a.tenantId)).toBe(0);
    expect(await contar(admin, "audit_log", c.a.tenantId)).toBe(0);

    const erro = captura.json().find((l) => l.msg === "erro na requisição");
    expect(erro).toBeDefined(); // controle: o erro foi logado (só o tipo)
    expect(erro!.err.type).toBe("Error");
    expect(captura.tudo()).not.toContain("MENSAGEM_SECRETA_XYZ");

    expect((await postJson(novoApp(captura), c.a.farm, { text: lerExemplo(1).txt })).statusCode).toBe(201); // controle
  });
});
