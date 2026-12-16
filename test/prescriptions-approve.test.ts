import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { Auth } from "../src/auth/tipos.ts";
import { withTenant } from "../src/db/withTenant.ts";
import { ErroDeNegocio } from "../src/erros.ts";
import { STATUS, type StatusDaReceita } from "../src/prescriptions/status.ts";
import { OUTRO_SEGREDO, SEGREDO_TESTE, bearer, tokenForjado } from "./fixtures/auth.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import {
  cabecalho,
  capturaDeLog,
  criarCenario,
  limparCenario,
  lerExemplo,
  type Cenario,
} from "./fixtures/receitas.ts";

// Aprovação de receitas: POST /prescriptions/:id/approve e approvePrescription(). Setup e conferência de
// estado pelo admin; a requisição sempre passa pelo pool zeleno_app (RLS valendo).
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

type Resultado =
  | { kind: "approved"; id: string; status: string }
  | { kind: "not_found" }
  | { kind: "conflict" };

// Import em tempo de execução: enquanto approve.ts não existe, cada teste que o usa falha sozinho
// (em vez de o arquivo inteiro não carregar) e o typecheck continua passando.
async function approvePrescription(p: pg.Pool, auth: Auth, id: string): Promise<Resultado> {
  const caminho: string = "../src/prescriptions/approve.ts";
  const modulo = (await import(/* @vite-ignore */ caminho)) as {
    approvePrescription: (p: pg.Pool, auth: Auth, id: string) => Promise<Resultado>;
  };
  return modulo.approvePrescription(p, auth, id);
}

function novoApp(opts: { pool?: pg.Pool; captura?: ReturnType<typeof capturaDeLog> } = {}): FastifyInstance {
  const app = buildApp({
    pool: opts.pool ?? pool,
    jwtSecret: SEGREDO_TESTE,
    nodeEnv: "test",
    ...(opts.captura ? { logLevel: "info", logStream: opts.captura.stream } : { logLevel: "silent" }),
  });
  apps.push(app);
  return app;
}

const aprovar = async (app: FastifyInstance, auth: Auth, id: string) =>
  app.inject({ method: "POST", url: `/prescriptions/${id}/approve`, headers: await cabecalho(auth) });

const aprovarComJsonMalformado = async (app: FastifyInstance, headers: Record<string, string>, id: string) =>
  app.inject({
    method: "POST",
    url: `/prescriptions/${id}/approve`,
    headers: { ...headers, "content-type": "application/json" },
    payload: "{ isto nao e json",
  });

async function criarReceita(tenant: Cenario["a"], status: StatusDaReceita = STATUS.PENDING_REVIEW): Promise<string> {
  const id = randomUUID();
  const aprovada = status === STATUS.APPROVED;
  await admin.query(
    `INSERT INTO prescriptions (id, tenant_id, source, extracted, status, approved_by, approved_at)
     VALUES ($1, $2, 'text', $3, $4, $5, $6)`,
    [id, tenant.tenantId, JSON.stringify(lerExemplo(1).json), status, aprovada ? tenant.farm.userId : null, aprovada ? new Date() : null],
  );
  return id;
}

// Tudo o que a aprovação pode mudar. O conteúdo da receita fica de fora (dado de paciente).
async function estado(id: string) {
  const [r, a, o] = [
    await admin.query("SELECT status, approved_by, approved_at FROM prescriptions WHERE id = $1", [id]),
    await admin.query("SELECT tenant_id, actor_id, action FROM audit_log WHERE prescription_id = $1 ORDER BY id", [id]),
    await admin.query("SELECT tenant_id, event_type, status FROM erp_outbox WHERE prescription_id = $1", [id]),
  ];
  return { receita: r.rows[0], auditoria: a.rows, outbox: o.rows };
}

const intacta = (status: StatusDaReceita = STATUS.PENDING_REVIEW) => ({
  receita: { status, approved_by: null, approved_at: null },
  auditoria: [],
  outbox: [],
});

const aprovadaPor = (auth: Auth) => ({
  receita: { status: "APPROVED", approved_by: auth.userId, approved_at: expect.any(Date) },
  auditoria: [{ tenant_id: auth.tenantId, actor_id: auth.userId, action: "PRESCRIPTION_APPROVED" }],
  outbox: [{ tenant_id: auth.tenantId, event_type: "prescription.approved", status: "PENDING" }],
});

async function esperarAprovacao(app: FastifyInstance, auth: Auth, id: string) {
  const res = await aprovar(app, auth, id);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ id, status: "APPROVED" });
  expect(await estado(id)).toEqual(aprovadaPor(auth));
}

// Pool zeleno_app de verdade, com um observador na frente de cada query: serve para contar transações
// e para forçar a falha de um comando específico. withTenant e a RLS continuam os reais.
function poolObservado(antesDe: (sql: string) => void): pg.Pool {
  return {
    connect: async () => {
      const client = await pool.connect();
      return {
        query: async (sql: string, valores?: unknown[]) => {
          antesDe(sql);
          return client.query(sql, valores);
        },
        release: (descartar?: boolean) => client.release(descartar),
      };
    },
  } as unknown as pg.Pool;
}

describe("POST /prescriptions/:id/approve: caminho feliz", () => {
  it("o farmacêutico aprova e recebe 200, com status, autor, data, uma auditoria e um evento PENDING", async () => {
    const id = await criarReceita(c.a);
    expect(await estado(id)).toEqual(intacta());
    await esperarAprovacao(novoApp(), c.a.farm, id);
  });

  it("a aprovação usa uma única transação para status, auditoria e outbox", async () => {
    const id = await criarReceita(c.a);
    const comandos: string[] = [];
    await esperarAprovacao(novoApp({ pool: poolObservado((sql) => comandos.push(sql.trim())) }), c.a.farm, id);

    expect(comandos.filter((s) => /^BEGIN\b/i.test(s))).toHaveLength(1);
    expect(comandos.filter((s) => /^COMMIT\b/i.test(s))).toHaveLength(1);
    const inicio = comandos.findIndex((s) => /^BEGIN\b/i.test(s));
    const fim = comandos.findIndex((s) => /^COMMIT\b/i.test(s));
    for (const escrita of [/UPDATE\s+prescriptions/i, /INSERT\s+INTO\s+audit_log/i, /INSERT\s+INTO\s+erp_outbox/i]) {
      const posicao = comandos.findIndex((s) => escrita.test(s));
      expect(posicao).toBeGreaterThan(inicio);
      expect(posicao).toBeLessThan(fim);
    }
  });

  it("ignora tenantId, role, userId e status vindos do corpo, da query e de headers soltos", async () => {
    const id = await criarReceita(c.a);
    const res = await novoApp().inject({
      method: "POST",
      url: `/prescriptions/${id}/approve?tenantId=${c.b.tenantId}&role=attendant&userId=${c.b.farm.userId}`,
      headers: { ...(await cabecalho(c.a.farm)), "x-tenant-id": c.b.tenantId, "x-role": "attendant", "x-user-id": c.b.farm.userId },
      payload: { tenantId: c.b.tenantId, role: "attendant", userId: c.b.farm.userId, approved_by: c.b.farm.userId, status: "REJECTED" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id, status: "APPROVED" });
    expect(await estado(id)).toEqual(aprovadaPor(c.a.farm));
  });
});

describe("POST /prescriptions/:id/approve: 401", () => {
  const casos = [
    { nome: "sem token", headers: async (): Promise<Record<string, string>> => ({}) },
    { nome: "com token que não é JWT", headers: async () => bearer("nao-e-um-jwt") },
    {
      nome: "com token assinado por outro segredo",
      headers: async () => bearer(await tokenForjado({ segredo: OUTRO_SEGREDO, sub: c.a.farm.userId, tenantId: c.a.tenantId })),
    },
    {
      nome: "com token expirado",
      headers: async () => bearer(await tokenForjado({ sub: c.a.farm.userId, tenantId: c.a.tenantId, exp: 1000 })),
    },
  ];

  it.each(casos)("responde 401 $nome e não muda nada; com token válido a mesma rota dá 200", async ({ headers }) => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    const res = await app.inject({ method: "POST", url: `/prescriptions/${id}/approve`, headers: await headers() });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "unauthorized", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });

  it("o 401 vem antes do parse do corpo: sem token e com JSON malformado responde 401", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    const res = await aprovarComJsonMalformado(app, {}, id);
    expect(res.statusCode).toBe(401);
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });
});

describe("POST /prescriptions/:id/approve: 403 e sua precedência", () => {
  const forbidden = (res: { statusCode: number; json: () => any }) => {
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "forbidden", requestId: expect.any(String) });
  };

  it("o atendente recebe 403 em receita pendente do próprio tenant e nada muda", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    forbidden(await aprovar(app, c.a.atend, id));
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });

  it("o atendente com JSON malformado recebe 403, porque o papel é conferido antes do parse do corpo", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    forbidden(await aprovarComJsonMalformado(app, await cabecalho(c.a.atend), id));
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });

  it("o atendente com id que não é UUID recebe 403, e o farmacêutico recebe 404", async () => {
    const app = novoApp();
    forbidden(await aprovar(app, c.a.atend, "nao-e-uuid"));
    const doFarm = await aprovar(app, c.a.farm, "nao-e-uuid");
    expect(doFarm.statusCode).toBe(404);

    await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
  });

  it("o atendente com id inexistente recebe 403, e o farmacêutico recebe 404", async () => {
    const app = novoApp();
    const id = randomUUID();
    forbidden(await aprovar(app, c.a.atend, id));
    expect((await aprovar(app, c.a.farm, id)).statusCode).toBe(404);

    await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
  });

  it("o atendente recebe 403 em receita de outro tenant, que continua intacta", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    forbidden(await aprovar(app, c.b.atend, id));
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });

  it.each([STATUS.APPROVED, STATUS.REJECTED])(
    "o atendente recebe 403 em receita %s, e o farmacêutico recebe 409 na mesma receita",
    async (status) => {
      const id = await criarReceita(c.a, status);
      const antes = await estado(id);
      const app = novoApp();
      forbidden(await aprovar(app, c.a.atend, id));
      expect((await aprovar(app, c.a.farm, id)).statusCode).toBe(409);
      expect(await estado(id)).toEqual(antes);

      await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
    },
  );

  it("role pharmacist no corpo, na query e em header não promove o atendente", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    const res = await app.inject({
      method: "POST",
      url: `/prescriptions/${id}/approve?role=pharmacist`,
      headers: { ...(await cabecalho(c.a.atend)), "x-role": "pharmacist" },
      payload: { role: "pharmacist", userId: c.a.farm.userId },
    });
    forbidden(res);
    expect(await estado(id)).toEqual(intacta());

    await esperarAprovacao(app, c.a.farm, id);
  });
});

describe("POST /prescriptions/:id/approve: 404 e isolamento", () => {
  it.each(["123", "nao-e-uuid", "00000000-0000-0000-0000-00000000000"])(
    "responde 404 not_found quando o id não é UUID, sem consultar o banco: %j",
    async (ruim) => {
      const comandos: string[] = [];
      const app = novoApp({ pool: poolObservado((sql) => comandos.push(sql)) });
      const res = await aprovar(app, c.a.farm, ruim);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not_found", requestId: expect.any(String) });
      expect(comandos).toEqual([]);

      await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
    },
  );

  it("responde 404 not_found quando o id é um UUID inexistente", async () => {
    const app = novoApp();
    const res = await aprovar(app, c.a.farm, randomUUID());
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found", requestId: expect.any(String) });

    await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
  });

  it("o farmacêutico do tenant B recebe 404 na receita pendente do tenant A, que continua intacta até o dono aprovar", async () => {
    const quem = await pool.query<{ u: string }>("SELECT current_user AS u");
    expect(quem.rows).toEqual([{ u: "zeleno_app" }]);
    const id = await criarReceita(c.a);
    const app = novoApp();

    const res = await aprovar(app, c.b.farm, id);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(intacta());
    const lerComo = (tenantId: string) =>
      withTenant(pool, tenantId, async (client) => (await client.query("SELECT status FROM prescriptions WHERE id = $1", [id])).rows);
    expect(await lerComo(c.b.tenantId)).toEqual([]);
    expect(await lerComo(c.a.tenantId)).toEqual([{ status: "PENDING_REVIEW" }]);

    await esperarAprovacao(app, c.a.farm, id);
  });

  it.each([STATUS.APPROVED, STATUS.REJECTED])(
    "o farmacêutico do tenant B recebe 404, e não 409, em receita %s do tenant A",
    async (status) => {
      const id = await criarReceita(c.a, status);
      const antes = await estado(id);
      const app = novoApp();

      const doOutro = await aprovar(app, c.b.farm, id);
      expect(doOutro.statusCode).toBe(404);
      expect(doOutro.json()).toEqual({ error: "not_found", requestId: expect.any(String) });
      // controle: para o dono a receita existe e o conflito é visível
      expect((await aprovar(app, c.a.farm, id)).statusCode).toBe(409);
      expect(await estado(id)).toEqual(antes);
    },
  );
});

describe("POST /prescriptions/:id/approve: 409", () => {
  // Sem linha na outbox de propósito: se faltar a guarda de status, o UNIQUE não mascara o defeito.
  it.each([STATUS.APPROVED, STATUS.REJECTED])(
    "responde 409 conflict em receita %s sem tocar em status, auditoria nem outbox",
    async (status) => {
      const id = await criarReceita(c.a, status);
      const antes = await estado(id);
      expect(antes.auditoria).toEqual([]);
      expect(antes.outbox).toEqual([]);
      const app = novoApp();

      const res = await aprovar(app, c.a.farm, id);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "conflict", requestId: expect.any(String) });
      expect(await estado(id)).toEqual(antes);

      await esperarAprovacao(app, c.a.farm, await criarReceita(c.a));
    },
  );

  it("a segunda aprovação em sequência responde 409 e mantém uma auditoria e um evento", async () => {
    const id = await criarReceita(c.a);
    const app = novoApp();
    await esperarAprovacao(app, c.a.farm, id);
    const antes = await estado(id);

    const res = await aprovar(app, c.a.farm, id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "conflict", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(antes);
  });

  it("duas aprovações simultâneas dão um 200 e um 409, com uma auditoria e um evento", async () => {
    const id = await criarReceita(c.a);
    const captura = capturaDeLog();
    const app = novoApp({ captura });
    await app.ready();
    const headers = await cabecalho(c.a.farm);
    const disparar = () =>
      Promise.resolve().then(() => app.inject({ method: "POST", url: `/prescriptions/${id}/approve`, headers }));

    // O admin segura a linha até as DUAS requisições estarem paradas no lock: a corrida é garantida.
    const trava = await admin.connect();
    let respostas: Promise<{ statusCode: number; json: () => any }[]>;
    let esperando = 0;
    try {
      await trava.query("BEGIN");
      await trava.query("SELECT 1 FROM prescriptions WHERE id = $1 FOR UPDATE", [id]);
      let terminou = false;
      respostas = Promise.all([disparar(), disparar()]).finally(() => {
        terminou = true;
      });
      respostas.catch(() => {});
      const limite = Date.now() + 3000;
      while (!terminou && Date.now() < limite) {
        const r = await admin.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND usename = 'zeleno_app' AND wait_event_type = 'Lock'`,
        );
        esperando = r.rows[0]!.n;
        if (esperando >= 2) break;
        await new Promise((ok) => setTimeout(ok, 20));
      }
    } finally {
      await trava.query("ROLLBACK");
      trava.release();
    }

    const rs = await respostas;
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(esperando).toBe(2);
    expect(rs.find((r) => r.statusCode === 409)!.json()).toEqual({ error: "conflict", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(aprovadaPor(c.a.farm));
    // O 409 vem da guarda de status, e não de um estouro do UNIQUE da outbox.
    expect(captura.json().filter((l) => l.err?.code === "23505")).toHaveLength(0);
  });
});

describe("mesma transação: status, auditoria e outbox", () => {
  it("desfaz status, approved_by e auditoria quando o INSERT da outbox viola o UNIQUE, e não emite log de sucesso", async () => {
    const id = await criarReceita(c.a);
    await admin.query(
      "INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, 'prescription.approved')",
      [c.a.tenantId, id],
    );
    const antes = await estado(id);
    const captura = capturaDeLog();
    const app = novoApp({ captura });

    const res = await aprovar(app, c.a.farm, id);
    expect(res.statusCode).toBe(409); // 23505 -> 409 pelo tratador de erros que já existe
    expect(res.json()).toEqual({ error: "conflict", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(antes);
    expect(antes.receita).toEqual(intacta().receita);
    expect(antes.auditoria).toEqual([]);

    const erro = captura.json().find((l) => l.msg === "erro na requisição");
    expect(erro?.err).toEqual({ type: expect.any(String), code: "23505", constraint: expect.any(String) });
    expect(captura.json().filter((l) => l.prescriptionId !== undefined)).toHaveLength(0);
    expect(captura.tudo().includes(id)).toBe(false); // nem o detail do Postgres, que citaria o id

    // controle positivo: no mesmo app, uma receita sem o evento pré-existente é aprovada e logada
    const outra = await criarReceita(c.a);
    await esperarAprovacao(app, c.a.farm, outra);
    expect(captura.json().filter((l) => l.prescriptionId === outra)).toHaveLength(1);
  });

  it.each([
    { nome: "o INSERT da auditoria", alvo: /INSERT\s+INTO\s+audit_log/i },
    { nome: "o INSERT da outbox", alvo: /INSERT\s+INTO\s+erp_outbox/i },
    { nome: "o COMMIT", alvo: /^\s*COMMIT\b/i },
  ])("quando falha $nome, responde 500, nada persiste e nenhum log de sucesso sai", async ({ alvo }) => {
    const id = await criarReceita(c.a);
    let injetadas = 0;
    const quebrado = poolObservado((sql) => {
      if (alvo.test(sql)) {
        injetadas++;
        throw new Error("falha injetada pelo teste");
      }
    });
    const captura = capturaDeLog();

    const res = await aprovar(novoApp({ pool: quebrado, captura }), c.a.farm, id);
    expect(injetadas).toBe(1);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "internal_error", requestId: expect.any(String) });
    expect(await estado(id)).toEqual(intacta());
    expect(captura.json().filter((l) => l.prescriptionId !== undefined)).toHaveLength(0);

    await esperarAprovacao(novoApp(), c.a.farm, id);
  });
});

describe("approvePrescription() chamada direto", () => {
  it("com attendant rejeita com ErroDeNegocio 403 forbidden sem pedir conexão ao banco, e nada muda", async () => {
    const id = await criarReceita(c.a);
    // controle primeiro: garante que o módulo existe e que o caminho legítimo funciona
    const outra = await criarReceita(c.a);
    expect(await approvePrescription(pool, c.a.farm, outra)).toEqual({ kind: "approved", id: outra, status: "APPROVED" });
    expect(await estado(outra)).toEqual(aprovadaPor(c.a.farm));

    const connect = vi.spyOn(pool, "connect");
    const query = vi.spyOn(pool, "query");
    const erro = await approvePrescription(pool, c.a.atend, id).then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(ErroDeNegocio);
    expect(erro).toMatchObject({ status: 403, code: "forbidden" });
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    connect.mockRestore();
    query.mockRestore();
    expect(await estado(id)).toEqual(intacta());
  });

  it("devolve not_found para o farmacêutico de outro tenant e approved para o dono", async () => {
    const id = await criarReceita(c.a);
    expect(await approvePrescription(pool, c.b.farm, id)).toEqual({ kind: "not_found" });
    expect(await estado(id)).toEqual(intacta());
    expect(await approvePrescription(pool, c.a.farm, id)).toEqual({ kind: "approved", id, status: "APPROVED" });
    expect(await estado(id)).toEqual(aprovadaPor(c.a.farm));
  });

  it.each([STATUS.APPROVED, STATUS.REJECTED])("devolve conflict para receita %s e não muda nada", async (status) => {
    const id = await criarReceita(c.a, status);
    const antes = await estado(id);
    expect(await approvePrescription(pool, c.a.farm, id)).toEqual({ kind: "conflict" });
    expect(await estado(id)).toEqual(antes);

    const pendente = await criarReceita(c.a);
    expect((await approvePrescription(pool, c.a.farm, pendente)).kind).toBe("approved");
  });
});

describe("log da aprovação: só IDs", () => {
  it("emite uma linha com requestId, tenantId, userId e prescriptionId, e nenhuma com paciente, CPF, nascimento ou texto", async () => {
    const id = await criarReceita(c.a);
    const captura = capturaDeLog();
    const app = novoApp({ captura });

    expect((await aprovar(app, c.a.atend, id)).statusCode).toBe(403);
    expect((await aprovar(app, c.b.farm, id)).statusCode).toBe(404);
    expect(captura.json().filter((l) => l.prescriptionId !== undefined && l.userId === c.a.farm.userId)).toHaveLength(0);
    await esperarAprovacao(app, c.a.farm, id);
    expect((await aprovar(app, c.a.farm, id)).statusCode).toBe(409);

    const concluidas = captura.json().filter((l) => l.msg === "request completed");
    expect(concluidas.map((l) => l.res.statusCode)).toEqual([403, 404, 200, 409]);
    const daAprovacao = captura.json().filter((l) => l.prescriptionId === id && l.userId === c.a.farm.userId && l.tenantId === c.a.tenantId);
    expect(daAprovacao).toHaveLength(1);
    expect(daAprovacao[0]!.requestId).toBe(concluidas[2]!.req.requestId);

    const { txt, json } = lerExemplo(1);
    const [ano, mes, dia] = String(json.patient.birthDate).split("-");
    const sentinelas: string[] = [
      json.patient.name,
      json.patient.cpf,
      json.patient.birthDate,
      `${dia}/${mes}/${ano}`,
      ...txt.split("\n").map((l) => l.trim()).filter((l) => l.length >= 10),
    ];
    expect(sentinelas.every((s) => typeof s === "string" && s.length >= 6)).toBe(true); // controle: há o que procurar
    const saida = captura.tudo();
    // Compara só índices, para uma falha não imprimir dado de paciente.
    expect(sentinelas.flatMap((s, i) => (saida.includes(s) ? [i] : []))).toEqual([]);
  });
});

describe("limites no código-fonte", () => {
  const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
  const APPROVE = join(SRC, "prescriptions", "approve.ts");

  it.each(["approve.ts", "routes.ts"])(
    "%s não importa nada de src/erp/, nem indiretamente: quem chama o ERP é o worker",
    (arquivo) => {
      expect(existsSync(APPROVE), "src/prescriptions/approve.ts precisa existir").toBe(true);
      const vistos = new Set<string>();
      const proibidos: string[] = [];
      const visitar = (caminho: string): void => {
        if (vistos.has(caminho)) return;
        vistos.add(caminho);
        const fonte = readFileSync(caminho, "utf8");
        for (const m of fonte.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
          const alvo = resolve(dirname(caminho), m[1]!);
          if (relative(SRC, alvo).split(/[\\/]/)[0] === "erp") proibidos.push(`${relative(SRC, caminho)} -> ${m[1]}`);
          else if (existsSync(alvo)) visitar(alvo);
        }
      };
      visitar(join(SRC, "prescriptions", arquivo));
      expect(vistos.size).toBeGreaterThan(1); // controle: os imports foram de fato seguidos
      expect(proibidos).toEqual([]);
    },
  );

  it("o texto APPROVED só aparece em status.ts e approve.ts: nenhum outro código aprova", () => {
    const comAprovado = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".ts"))
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => /\bAPPROVED\b/.test(readFileSync(join(SRC, f), "utf8")))
      .sort();
    expect(comAprovado).toEqual(["prescriptions/approve.ts", "prescriptions/status.ts"]);
  });
});
