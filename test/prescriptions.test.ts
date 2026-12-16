import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { MockExtractor, type PrescriptionExtractor } from "../src/prescriptions/extractor.ts";
import { carregarCatalogo } from "../src/prescriptions/mock-catalog.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import { SEGREDO_TESTE } from "./fixtures/auth.ts";
import {
  PASTA_FIXTURES,
  cabecalho,
  contar,
  criarCenario,
  limparCenario,
  lerExemplo,
  multipart,
  multipartPdf,
  type Cenario,
} from "./fixtures/receitas.ts";

// Recebimento de receitas: POST/GET /prescriptions. Cada teste cria dois tenants de ID único (setup pelo
// admin), usa o app com o pool zeleno_app (RLS valendo) e confere o estado final pelo admin.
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

function novoApp(extractor: PrescriptionExtractor = extratorReal()): FastifyInstance {
  const app = buildApp({ pool, jwtSecret: SEGREDO_TESTE, nodeEnv: "test", logLevel: "silent", extractor });
  apps.push(app);
  return app;
}

const postJson = async (app: FastifyInstance, auth: Cenario["a"]["farm"], payload: unknown) =>
  app.inject({ method: "POST", url: "/prescriptions", headers: await cabecalho(auth), payload: payload as object });

const get = async (app: FastifyInstance, auth: Cenario["a"]["farm"], id: string) =>
  app.inject({ method: "GET", url: `/prescriptions/${id}`, headers: await cabecalho(auth) });

const nReceitas = (tenantId: string) => contar(admin, "prescriptions", tenantId);
const nAuditorias = (tenantId: string) => contar(admin, "audit_log", tenantId);

describe("POST /prescriptions com texto", () => {
  const casos = [
    { exemplo: 1 as const, quem: "atendente", auth: (x: Cenario) => x.a.atend },
    { exemplo: 1 as const, quem: "farmacêutico", auth: (x: Cenario) => x.a.farm },
    { exemplo: 2 as const, quem: "atendente", auth: (x: Cenario) => x.a.atend },
    { exemplo: 2 as const, quem: "farmacêutico", auth: (x: Cenario) => x.a.farm },
  ];

  it.each(casos)(
    "cria a receita do exemplo $exemplo como PENDING_REVIEW com auditoria, quando enviada por $quem",
    async ({ exemplo, auth }) => {
      const { txt, json } = lerExemplo(exemplo);
      const quem = auth(c);
      const res = await postJson(novoApp(), quem, { text: txt });

      expect(res.statusCode).toBe(201);
      const corpo = res.json();
      expect(corpo.status).toBe("PENDING_REVIEW");
      expect(corpo.extracted).toEqual(json);

      const linha = await admin.query("SELECT tenant_id, source, status, extracted FROM prescriptions WHERE id = $1", [corpo.id]);
      expect(linha.rows).toHaveLength(1);
      expect(linha.rows[0]).toMatchObject({ tenant_id: quem.tenantId, source: "text", status: "PENDING_REVIEW" });
      expect(linha.rows[0].extracted).toEqual(json);

      const aud = await admin.query("SELECT tenant_id, actor_id, action FROM audit_log WHERE prescription_id = $1", [corpo.id]);
      expect(aud.rows).toEqual([{ tenant_id: quem.tenantId, actor_id: quem.userId, action: "PRESCRIPTION_CREATED" }]);
    },
  );
});

describe("POST /prescriptions com PDF", () => {
  it.each([1, 2] as const)("cria a receita do PDF do exemplo %i com source pdf e os dados esperados", async (n) => {
    const { pdf, json } = lerExemplo(n);
    const m = multipartPdf(pdf);
    const res = await novoApp().inject({
      method: "POST",
      url: "/prescriptions",
      headers: { ...(await cabecalho(c.a.atend)), ...m.headers },
      payload: m.payload,
    });

    expect(res.statusCode).toBe(201);
    const corpo = res.json();
    expect(corpo.status).toBe("PENDING_REVIEW");
    expect(corpo.extracted).toEqual(json); // o exemplo 2 inclui pharmacistNotes

    const linha = await admin.query("SELECT source, status, tenant_id FROM prescriptions WHERE id = $1", [corpo.id]);
    expect(linha.rows).toEqual([{ source: "pdf", status: "PENDING_REVIEW", tenant_id: c.a.tenantId }]);
    expect(await nAuditorias(c.a.tenantId)).toBe(1);
  });
});

describe("o status nunca vem da IA nem do corpo", () => {
  it.each(["APPROVED", "PENDING_REVIEW"])(
    "recusa com 422 invalid_extraction o extrator que devolve status %s, sem gravar nada",
    async (status) => {
      const { txt, json } = lerExemplo(1);
      const extratorMau: PrescriptionExtractor = { extract: async () => ({ ...json, status }) };

      const res = await postJson(novoApp(extratorMau), c.a.farm, { text: txt });
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toBe("invalid_extraction");
      expect(res.json().campos).toContain("status");
      expect(await nReceitas(c.a.tenantId)).toBe(0);
      expect(await nAuditorias(c.a.tenantId)).toBe(0);

      // controle positivo: o extrator legítimo, no mesmo tenant, grava
      const ok = await postJson(novoApp(), c.a.farm, { text: txt });
      expect(ok.statusCode).toBe(201);
      expect(await nReceitas(c.a.tenantId)).toBe(1);
    },
  );

  it("recusa com 422 invalid_body o corpo com status, sem gravar nada", async () => {
    const { txt } = lerExemplo(1);
    const res = await postJson(novoApp(), c.a.farm, { text: txt, status: "APPROVED" });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("invalid_body");
    expect(res.json().campos).toEqual(["status"]);
    expect(await nReceitas(c.a.tenantId)).toBe(0);

    const ok = await postJson(novoApp(), c.a.farm, { text: txt });
    expect(ok.statusCode).toBe(201);
    expect(await nReceitas(c.a.tenantId)).toBe(1);
  });

  it("deixa toda receita criada por POST em PENDING_REVIEW e nenhuma em APPROVED", async () => {
    const app = novoApp();
    for (const n of [1, 2] as const) {
      for (const quem of [c.a.atend, c.a.farm]) {
        expect((await postJson(app, quem, { text: lerExemplo(n).txt })).statusCode).toBe(201);
      }
    }
    const r = await admin.query<{ status: string; n: string }>(
      "SELECT status, count(*) AS n FROM prescriptions WHERE tenant_id = $1 GROUP BY status",
      [c.a.tenantId],
    );
    expect(r.rows).toEqual([{ status: "PENDING_REVIEW", n: "4" }]);
  });
});

describe("mesma transação: receita e auditoria", () => {
  it("desfaz o INSERT da receita quando a auditoria falha (usuário inexistente), e responde 409 conflict", async () => {
    const { txt } = lerExemplo(1);
    const fantasma = { userId: "u-fantasma", tenantId: c.a.tenantId, role: "attendant" as const };

    const res = await postJson(novoApp(), fantasma, { text: txt });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("conflict");
    expect(await nReceitas(c.a.tenantId)).toBe(0);
    expect(await nAuditorias(c.a.tenantId)).toBe(0);

    // controle positivo: com usuário real o mesmo POST grava receita e auditoria
    const ok = await postJson(novoApp(), c.a.farm, { text: txt });
    expect(ok.statusCode).toBe(201);
    expect(await nReceitas(c.a.tenantId)).toBe(1);
    expect(await nAuditorias(c.a.tenantId)).toBe(1);
  });
});

describe("GET /prescriptions/:id e isolamento entre tenants", () => {
  it("entrega a receita ao tenant dono e responde 404 not_found ao outro tenant, igual a um id inexistente", async () => {
    const app = novoApp();
    const criada = await postJson(app, c.a.atend, { text: lerExemplo(1).txt });
    expect(criada.statusCode).toBe(201);
    const id = criada.json().id as string;

    // controle positivo: o dono lê o mesmo conteúdo
    const doDono = await get(app, c.a.farm, id);
    expect(doDono.statusCode).toBe(200);
    expect(doDono.json()).toEqual({ id, status: "PENDING_REVIEW", source: "text", extracted: lerExemplo(1).json, erp: null });

    const doOutro = await get(app, c.b.farm, id);
    expect(doOutro.statusCode).toBe(404);
    const inexistente = await get(app, c.b.farm, randomUUID());
    expect(inexistente.statusCode).toBe(404);

    expect(doOutro.json().error).toBe("not_found");
    expect(Object.keys(doOutro.json()).sort()).toEqual(Object.keys(inexistente.json()).sort());
    expect(Object.keys(doOutro.json()).sort()).toEqual(["error", "requestId"]);
    expect(doOutro.json().error).toBe(inexistente.json().error);
    expect(doOutro.json().requestId).not.toBe(inexistente.json().requestId);
    expect(doOutro.body).not.toContain(lerExemplo(1).json.patient.name);

    // a receita segue intacta para o dono (o outro tenant não alterou nada)
    expect((await get(app, c.a.farm, id)).statusCode).toBe(200);
    expect(await nReceitas(c.b.tenantId)).toBe(0);
  });

  it.each(["123", "../x", "nao-e-uuid", "00000000-0000-0000-0000-00000000000"])(
    "responde 404 (nunca 500) quando o id não é UUID: %j",
    async (ruim) => {
      const app = novoApp();
      const criada = await postJson(app, c.a.farm, { text: lerExemplo(1).txt });
      expect((await get(app, c.a.farm, criada.json().id)).statusCode).toBe(200); // controle

      const res = await get(app, c.a.farm, encodeURIComponent(ruim));
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("not_found");
    },
  );
});

describe("POST /prescriptions: validação da entrada (nada é gravado)", () => {
  const textoOk = () => lerExemplo(1).txt;
  const SEIS_MB = 5 * 1024 * 1024 + 1024;

  type Caso = {
    nome: string;
    enviar: (app: FastifyInstance) => Promise<{ statusCode: number; json: () => any }>;
    status: number;
    erro?: string;
    campos?: string[];
  };
  const comJson = (payload: unknown) => async (app: FastifyInstance) => postJson(app, c.a.farm, payload);
  const comPdf = (conteudo: Buffer, campo = "file") => async (app: FastifyInstance) => {
    const m = multipartPdf(conteudo, campo);
    return app.inject({
      method: "POST",
      url: "/prescriptions",
      headers: { ...(await cabecalho(c.a.farm)), ...m.headers },
      payload: m.payload,
    });
  };

  const casos: Caso[] = [
    { nome: "texto desconhecido", enviar: comJson({ text: "Receita de um médico CRM-MG 999999" }), status: 422, erro: "unrecognized_prescription" },
    { nome: "JSON sem text", enviar: comJson({}), status: 422, erro: "invalid_body", campos: ["text"] },
    { nome: "text vazio", enviar: comJson({ text: "" }), status: 422, erro: "invalid_body", campos: ["text"] },
    { nome: "text com 20001 caracteres", enviar: comJson({ text: "a".repeat(20001) }), status: 422, erro: "invalid_body", campos: ["text"] },
    { nome: "campo extra", enviar: comJson({ text: "CRM-SP 000123", extra: 1 }), status: 422, erro: "invalid_body", campos: ["(campo desconhecido)"] },
    { nome: "text que não é string", enviar: comJson({ text: 123 }), status: 422, erro: "invalid_body", campos: ["text"] },
    { nome: "PDF falso (bytes que não começam com %PDF-)", enviar: comPdf(Buffer.from("isto nao e um pdf")), status: 422, erro: "invalid_file" },
    { nome: "PDF com cabeçalho porém corrompido", enviar: comPdf(Buffer.from("%PDF-1.4\nlixo sem estrutura nenhuma")), status: 422, erro: "invalid_file" },
    {
      nome: "PDF acima de 5 MB",
      enviar: comPdf(Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(SEIS_MB, 0x20)])),
      status: 422,
      erro: "invalid_file",
    },
    { nome: "arquivo em outro campo (arquivo)", enviar: comPdf(lerExemplo(1).pdf, "arquivo"), status: 422, erro: "invalid_file" },
    {
      nome: "multipart sem arquivo",
      enviar: async (app) => {
        const m = multipart([]);
        return app.inject({
          method: "POST",
          url: "/prescriptions",
          headers: { ...(await cabecalho(c.a.farm)), ...m.headers },
          payload: m.payload,
        });
      },
      status: 422,
    },
  ];

  it.each(casos)("recusa $nome com 422 e não grava nada", async ({ enviar, status, erro, campos }) => {
    const app = novoApp();
    const res = await enviar(app);
    expect(res.statusCode).toBe(status);
    if (erro) expect(res.json().error).toBe(erro);
    if (campos) expect(res.json().campos).toEqual(campos);
    expect(await nReceitas(c.a.tenantId)).toBe(0);
    expect(await nAuditorias(c.a.tenantId)).toBe(0);

    // controle positivo: o caso legítimo funciona no mesmo tenant
    const ok = await postJson(app, c.a.farm, { text: textoOk() });
    expect(ok.statusCode).toBe(201);
    expect(await nReceitas(c.a.tenantId)).toBe(1);
  });

  it("explica com mensagem clara que o texto não foi reconhecido", async () => {
    const res = await postJson(novoApp(), c.a.farm, { text: "Receita de um médico CRM-MG 999999" });
    expect(res.statusCode).toBe(422);
    expect(res.json().message).toBe("Receita não reconhecida pelo extrator");
  });
});

describe("autenticação nas rotas de receita", () => {
  it("responde 401 sem token no POST e no GET, e 201/200 com token", async () => {
    const app = novoApp();
    const { txt } = lerExemplo(1);

    const semTokenPost = await app.inject({ method: "POST", url: "/prescriptions", payload: { text: txt } });
    expect(semTokenPost.statusCode).toBe(401);
    expect(await nReceitas(c.a.tenantId)).toBe(0);

    const criada = await postJson(app, c.a.farm, { text: txt });
    expect(criada.statusCode).toBe(201);
    const id = criada.json().id as string;

    const semTokenGet = await app.inject({ method: "GET", url: `/prescriptions/${id}` });
    expect(semTokenGet.statusCode).toBe(401);
    expect((await get(app, c.a.farm, id)).statusCode).toBe(200);
  });

  it("ignora tenantId e role enviados no corpo e em headers: vale só o token", async () => {
    const app = novoApp();
    const res = await app.inject({
      method: "POST",
      url: "/prescriptions",
      headers: { ...(await cabecalho(c.a.atend)), "x-tenant-id": c.b.tenantId, "x-role": "pharmacist" },
      payload: { text: lerExemplo(1).txt },
    });
    expect(res.statusCode).toBe(201);
    const r = await admin.query("SELECT tenant_id FROM prescriptions WHERE id = $1", [res.json().id]);
    expect(r.rows).toEqual([{ tenant_id: c.a.tenantId }]);

    // tenantId no corpo é recusado (corpo estrito) e nada vai para o outro tenant
    const comTenant = await postJson(app, c.a.atend, { text: lerExemplo(1).txt, tenantId: c.b.tenantId });
    expect(comTenant.statusCode).toBe(422);
    expect(await nReceitas(c.b.tenantId)).toBe(0);
  });
});
