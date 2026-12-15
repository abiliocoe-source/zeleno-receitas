import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../src/db/withTenant.ts";
import {
  ATENDENTE_A,
  ATENDENTE_B,
  FARMACEUTICO_A,
  FARMACEUTICO_B,
  TENANT_A,
  TENANT_B,
  criarPoolAdmin,
  criarPoolApp,
  criarReceita,
  limparReceitas,
} from "./fixtures/db.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";

// Decisão 001: um schema, isolamento por RLS. Toda asserção de isolamento usa zeleno_app;
// o pool admin (ignora RLS) serve só para preparar dados e para conferir o estado final.
const TABELAS = ["tenants", "users", "prescriptions", "audit_log", "erp_outbox"];

let app: pg.Pool;
let admin: pg.Pool;
const criadas: string[] = [];

beforeAll(() => {
  prepararBancoDeTeste();
  app = criarPoolApp();
  admin = criarPoolAdmin();
});
afterEach(async () => {
  await limparReceitas(admin, criadas);
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const contar = async (c: pg.Pool | pg.PoolClient, sql: string, params: unknown[] = []): Promise<number> =>
  Number((await c.query(sql, params)).rows[0].n);

describe("RLS: sem tenant definido", () => {
  it("zeleno_app não enxerga nenhuma linha de users nem de prescriptions sem app.tenant_id", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);

    // controle positivo: o admin vê a receita e os usuários (os dados existem)
    expect(await contar(admin, "SELECT count(*) AS n FROM prescriptions WHERE id = $1", [id])).toBe(1);
    expect(await contar(admin, "SELECT count(*) AS n FROM users")).toBeGreaterThanOrEqual(4);
    // controle positivo: com tenant, zeleno_app vê
    const vistas = await withTenant(app, TENANT_A, (c) =>
      contar(c, "SELECT count(*) AS n FROM prescriptions WHERE id = $1", [id]),
    );
    expect(vistas).toBe(1);

    expect(await contar(app, "SELECT count(*) AS n FROM users")).toBe(0);
    expect(await contar(app, "SELECT count(*) AS n FROM prescriptions")).toBe(0);
  });
});

describe("RLS: leitura entre tenants", () => {
  it("cada tenant lê só a própria receita, nos dois sentidos", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);
    const q = "SELECT count(*) AS n FROM prescriptions WHERE id = $1";

    // controle positivo: cada um vê a sua
    expect(await withTenant(app, TENANT_A, (c) => contar(c, q, [idA]))).toBe(1);
    expect(await withTenant(app, TENANT_B, (c) => contar(c, q, [idB]))).toBe(1);
    // negativo: não vê a do outro
    expect(await withTenant(app, TENANT_B, (c) => contar(c, q, [idA]))).toBe(0);
    expect(await withTenant(app, TENANT_A, (c) => contar(c, q, [idB]))).toBe(0);

    // e uma listagem sem filtro só traz linhas do próprio tenant
    const donos = await withTenant(app, TENANT_A, async (c) =>
      (await c.query("SELECT DISTINCT tenant_id FROM prescriptions")).rows.map((r) => r.tenant_id),
    );
    expect(donos).toEqual([TENANT_A]);
  });
});

describe("RLS: escrita entre tenants", () => {
  it("tenant-a não consegue inserir receita com tenant_id de tenant-b (WITH CHECK)", async () => {
    const proprio = randomUUID();
    const alheio = randomUUID();
    criadas.push(proprio, alheio);
    const ins = "INSERT INTO prescriptions (id, tenant_id, source) VALUES ($1, $2, 'text')";

    // controle positivo: inserir no próprio tenant funciona
    await withTenant(app, TENANT_A, (c) => c.query(ins, [proprio, TENANT_A]));
    // negativo: 42501 = new row violates row-level security policy
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(ins, [alheio, TENANT_B])),
    ).rejects.toMatchObject({ code: "42501" });

    const { rows } = await admin.query("SELECT id FROM prescriptions WHERE id = ANY($1::uuid[])", [
      [proprio, alheio],
    ]);
    expect(rows.map((r) => r.id)).toEqual([proprio]);
  });

  it("tenant-a não altera receita de tenant-b: UPDATE afeta 0 linhas e o status segue igual", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);
    const upd = "UPDATE prescriptions SET status = 'REJECTED' WHERE id = $1";

    // controle positivo: altera a própria
    const propria = await withTenant(app, TENANT_A, (c) => c.query(upd, [idA]));
    expect(propria.rowCount).toBe(1);
    // negativo
    const alheia = await withTenant(app, TENANT_A, (c) => c.query(upd, [idB]));
    expect(alheia.rowCount).toBe(0);

    const { rows } = await admin.query("SELECT id, status FROM prescriptions WHERE id = ANY($1::uuid[])", [
      [idA, idB],
    ]);
    const status = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    expect(status[idA]).toBe("REJECTED");
    expect(status[idB]).toBe("PENDING_REVIEW");
  });
});

describe("RLS: o tenant não vaza pelo pool", () => {
  it("depois de withTenant(tenant-a), a mesma conexão reaproveitada não vê nada", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);
    const unico = criarPoolApp(1); // max 1 força a mesma conexão física
    try {
      const pidDentro = await withTenant(unico, TENANT_A, async (c) => {
        expect(await contar(c, "SELECT count(*) AS n FROM prescriptions WHERE id = $1", [id])).toBe(1); // controle
        return (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      });

      const fora = await unico.query(
        "SELECT pg_backend_pid() AS pid, current_setting('app.tenant_id', true) AS tenant, " +
          "(SELECT count(*) FROM prescriptions) AS n",
      );
      expect(fora.rows[0].pid).toBe(pidDentro); // provou que foi a mesma conexão
      expect(["", null]).toContain(fora.rows[0].tenant);
      expect(Number(fora.rows[0].n)).toBe(0);
    } finally {
      await unico.end();
    }
  });
});

describe("RLS: o papel da aplicação e as tabelas", () => {
  it("zeleno_app não é superuser nem tem BYPASSRLS (e o admin, sim, é diferente)", async () => {
    const q = "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user";
    // controle: a consulta identifica o admin como superuser (o contraste existe)
    expect((await admin.query(q)).rows[0].rolsuper).toBe(true);

    const { rows } = await app.query("SELECT current_user AS u, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    expect(rows[0]).toEqual({ u: "zeleno_app", rolsuper: false, rolbypassrls: false });
  });

  it("as 5 tabelas têm RLS ligada e FORÇADA", async () => {
    const { rows } = await app.query(
      "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class " +
        "WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[]) ORDER BY relname",
      [TABELAS],
    );
    expect(rows.map((r) => r.relname)).toEqual([...TABELAS].sort());
    for (const r of rows) {
      expect(r, r.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    }
  });
});

describe("audit_log é append-only para zeleno_app", () => {
  it("permite INSERT e SELECT, mas UPDATE falha com permission denied", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);

    // controle positivo: INSERT e SELECT funcionam
    await withTenant(app, TENANT_A, (c) =>
      c.query("INSERT INTO audit_log (tenant_id, prescription_id, actor_id, action) VALUES ($1, $2, $3, 'teste')", [
        TENANT_A,
        id,
        FARMACEUTICO_A,
      ]),
    );
    const lidas = await withTenant(app, TENANT_A, (c) =>
      contar(c, "SELECT count(*) AS n FROM audit_log WHERE prescription_id = $1", [id]),
    );
    expect(lidas).toBe(1);

    await expect(
      withTenant(app, TENANT_A, (c) =>
        c.query("UPDATE audit_log SET action = 'adulterada' WHERE prescription_id = $1", [id]),
      ),
    ).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("permission denied") });

    const { rows } = await admin.query("SELECT action FROM audit_log WHERE prescription_id = $1", [id]);
    expect(rows).toEqual([{ action: "teste" }]);
  });
});

describe("CHECK aprovada_tem_autor", () => {
  it("recusa APPROVED sem autor e data, e aceita APPROVED com autor e data", async () => {
    const semAutor = randomUUID();
    const comAutor = randomUUID();
    criadas.push(semAutor, comAutor);

    // controle positivo
    await withTenant(app, TENANT_A, (c) =>
      c.query(
        "INSERT INTO prescriptions (id, tenant_id, source, status, approved_by, approved_at) " +
          "VALUES ($1, $2, 'text', 'APPROVED', $3, now())",
        [comAutor, TENANT_A, FARMACEUTICO_A],
      ),
    );
    // negativos: sem approved_by/approved_at e só com um dos dois
    await expect(
      withTenant(app, TENANT_A, (c) =>
        c.query("INSERT INTO prescriptions (id, tenant_id, source, status) VALUES ($1, $2, 'text', 'APPROVED')", [
          semAutor,
          TENANT_A,
        ]),
      ),
    ).rejects.toMatchObject({ code: "23514", constraint: "aprovada_tem_autor" });
    await expect(
      withTenant(app, TENANT_A, (c) =>
        c.query(
          "INSERT INTO prescriptions (id, tenant_id, source, status, approved_by) VALUES ($1, $2, 'text', 'APPROVED', $3)",
          [semAutor, TENANT_A, FARMACEUTICO_A],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514", constraint: "aprovada_tem_autor" });

    const { rows } = await admin.query("SELECT id FROM prescriptions WHERE id = ANY($1::uuid[])", [
      [semAutor, comAutor],
    ]);
    expect(rows.map((r) => r.id)).toEqual([comAutor]);
  });

  it("recusa UPDATE para APPROVED sem autor numa receita existente", async () => {
    const id = await criarReceita(admin, TENANT_B, criadas);
    await expect(
      withTenant(app, TENANT_B, (c) => c.query("UPDATE prescriptions SET status = 'APPROVED' WHERE id = $1", [id])),
    ).rejects.toMatchObject({ code: "23514", constraint: "aprovada_tem_autor" });
    // controle positivo: com autor, o mesmo UPDATE passa
    const ok = await withTenant(app, TENANT_B, (c) =>
      c.query("UPDATE prescriptions SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1", [
        id,
        FARMACEUTICO_B,
      ]),
    );
    expect(ok.rowCount).toBe(1);
  });
});

describe("tenant_ids()", () => {
  it("devolve os IDs dos tenants para zeleno_app, mesmo sem app.tenant_id", async () => {
    // contraste: sem tenant, a tabela tenants está invisível, mas a função lista
    expect(await contar(app, "SELECT count(*) AS n FROM tenants")).toBe(0);
    const { rows } = await app.query("SELECT tenant_ids() AS id");
    const ids = rows.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([TENANT_A, TENANT_B]));
  });
});

describe("erp_outbox: entrega única por evento", () => {
  it("recusa a segunda inserção igual de (prescription_id, event_type)", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);
    const ins = "INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, $3)";

    // controle positivo: primeira inserção e outro event_type passam
    await withTenant(app, TENANT_A, (c) => c.query(ins, [TENANT_A, id, "prescription.approved"]));
    await withTenant(app, TENANT_A, (c) => c.query(ins, [TENANT_A, id, "prescription.outro"]));
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(ins, [TENANT_A, id, "prescription.approved"])),
    ).rejects.toMatchObject({ code: "23505" });

    const { rows } = await admin.query(
      "SELECT count(*) AS n FROM erp_outbox WHERE prescription_id = $1 AND event_type = 'prescription.approved'",
      [id],
    );
    expect(Number(rows[0].n)).toBe(1);
  });
});

const INS_AUDIT = "INSERT INTO audit_log (tenant_id, prescription_id, actor_id, action) VALUES ($1, $2, $3, 'teste')";
const INS_OUTBOX = "INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, 'prescription.approved')";

describe("RLS: leitura isolada em users, audit_log e erp_outbox", () => {
  it("cada tenant lê só os próprios usuários", async () => {
    const ids = (t: string) =>
      withTenant(app, t, async (c) => (await c.query("SELECT id FROM users ORDER BY id")).rows.map((r) => r.id));
    expect(await ids(TENANT_A)).toEqual([ATENDENTE_A, FARMACEUTICO_A].sort());
    expect(await ids(TENANT_B)).toEqual([ATENDENTE_B, FARMACEUTICO_B].sort());
  });

  it("audit_log e erp_outbox: linha de um tenant é invisível ao outro; sem tenant, zero linhas", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);
    await admin.query(INS_AUDIT, [TENANT_A, idA, FARMACEUTICO_A]);
    await admin.query(INS_AUDIT, [TENANT_B, idB, FARMACEUTICO_B]);
    await admin.query(INS_OUTBOX, [TENANT_A, idA]);
    await admin.query(INS_OUTBOX, [TENANT_B, idB]);

    const qa = "SELECT count(*) AS n FROM audit_log WHERE prescription_id = $1";
    const qo = "SELECT count(*) AS n FROM erp_outbox WHERE prescription_id = $1";
    // controle positivo: cada um vê a sua
    expect(await withTenant(app, TENANT_A, (c) => contar(c, qa, [idA]))).toBe(1);
    expect(await withTenant(app, TENANT_B, (c) => contar(c, qa, [idB]))).toBe(1);
    expect(await withTenant(app, TENANT_A, (c) => contar(c, qo, [idA]))).toBe(1);
    expect(await withTenant(app, TENANT_B, (c) => contar(c, qo, [idB]))).toBe(1);
    // negativo: nos dois sentidos
    expect(await withTenant(app, TENANT_B, (c) => contar(c, qa, [idA]))).toBe(0);
    expect(await withTenant(app, TENANT_A, (c) => contar(c, qa, [idB]))).toBe(0);
    expect(await withTenant(app, TENANT_B, (c) => contar(c, qo, [idA]))).toBe(0);
    expect(await withTenant(app, TENANT_A, (c) => contar(c, qo, [idB]))).toBe(0);
    // sem tenant
    expect(await contar(app, "SELECT count(*) AS n FROM audit_log")).toBe(0);
    expect(await contar(app, "SELECT count(*) AS n FROM erp_outbox")).toBe(0);
  });
});

describe("RLS: escrita em outro tenant em audit_log e erp_outbox", () => {
  it("INSERT com tenant_id de tenant-b feito por tenant-a falha com 42501", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);

    // controle positivo: no próprio tenant funciona
    await withTenant(app, TENANT_A, (c) => c.query(INS_AUDIT, [TENANT_A, idA, FARMACEUTICO_A]));
    await withTenant(app, TENANT_A, (c) => c.query(INS_OUTBOX, [TENANT_A, idA]));
    // negativo: dados do tenant-b são consistentes entre si, só o RLS pode barrar
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(INS_AUDIT, [TENANT_B, idB, FARMACEUTICO_B])),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(INS_OUTBOX, [TENANT_B, idB])),
    ).rejects.toMatchObject({ code: "42501" });

    const a = await admin.query("SELECT tenant_id FROM audit_log WHERE prescription_id = ANY($1::uuid[])", [[idA, idB]]);
    const o = await admin.query("SELECT tenant_id FROM erp_outbox WHERE prescription_id = ANY($1::uuid[])", [[idA, idB]]);
    expect(a.rows).toEqual([{ tenant_id: TENANT_A }]);
    expect(o.rows).toEqual([{ tenant_id: TENANT_A }]);
  });
});

describe("RLS: mover receita para outro tenant", () => {
  it("UPDATE SET tenant_id = 'tenant-b' falha por WITH CHECK e a receita segue no tenant-a", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);

    // controle positivo: UPDATE comum na mesma linha funciona
    const ok = await withTenant(app, TENANT_A, (c) =>
      c.query("UPDATE prescriptions SET status = 'REJECTED' WHERE id = $1", [id]),
    );
    expect(ok.rowCount).toBe(1);

    await expect(
      withTenant(app, TENANT_A, (c) =>
        c.query("UPDATE prescriptions SET tenant_id = $2 WHERE id = $1", [id, TENANT_B]),
      ),
    ).rejects.toMatchObject({ code: "42501" });

    const { rows } = await admin.query("SELECT tenant_id FROM prescriptions WHERE id = $1", [id]);
    expect(rows).toEqual([{ tenant_id: TENANT_A }]);
  });
});

describe("FKs compostos: filho só aponta para linha do mesmo tenant", () => {
  it("audit_log e erp_outbox não apontam para receita de outro tenant (23503)", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);

    // controle positivo: receita do próprio tenant
    await withTenant(app, TENANT_A, (c) => c.query(INS_AUDIT, [TENANT_A, idA, FARMACEUTICO_A]));
    await withTenant(app, TENANT_A, (c) => c.query(INS_OUTBOX, [TENANT_A, idA]));
    // negativo: tenant_id certo (passa o RLS), receita de tenant-b
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(INS_AUDIT, [TENANT_A, idB, FARMACEUTICO_A])),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(INS_OUTBOX, [TENANT_A, idB])),
    ).rejects.toMatchObject({ code: "23503" });
    // ator de outro tenant também é recusado
    await expect(
      withTenant(app, TENANT_A, (c) => c.query(INS_AUDIT, [TENANT_A, idA, FARMACEUTICO_B])),
    ).rejects.toMatchObject({ code: "23503" });

    const a = await admin.query("SELECT count(*) AS n FROM audit_log WHERE prescription_id = ANY($1::uuid[])", [[idA, idB]]);
    const o = await admin.query("SELECT count(*) AS n FROM erp_outbox WHERE prescription_id = ANY($1::uuid[])", [[idA, idB]]);
    expect(Number(a.rows[0].n)).toBe(1);
    expect(Number(o.rows[0].n)).toBe(1);
  });

  it("prescriptions.approved_by não aceita usuário de outro tenant (23503)", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);
    const upd = "UPDATE prescriptions SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1";

    await expect(withTenant(app, TENANT_A, (c) => c.query(upd, [id, FARMACEUTICO_B]))).rejects.toMatchObject({
      code: "23503",
    });
    const antes = await admin.query("SELECT status, approved_by FROM prescriptions WHERE id = $1", [id]);
    expect(antes.rows).toEqual([{ status: "PENDING_REVIEW", approved_by: null }]);

    // controle positivo: usuário do próprio tenant
    const ok = await withTenant(app, TENANT_A, (c) => c.query(upd, [id, FARMACEUTICO_A]));
    expect(ok.rowCount).toBe(1);
    const depois = await admin.query("SELECT status, approved_by FROM prescriptions WHERE id = $1", [id]);
    expect(depois.rows).toEqual([{ status: "APPROVED", approved_by: FARMACEUTICO_A }]);
  });
});

describe("grants mínimos de zeleno_app", () => {
  it("não altera role em users nem erp em tenants (permission denied), mas lê", async () => {
    // controle positivo: SELECT funciona
    const lido = await withTenant(app, TENANT_A, async (c) => ({
      role: (await c.query("SELECT role FROM users WHERE id = $1", [ATENDENTE_A])).rows[0].role,
      erp: (await c.query("SELECT erp FROM tenants WHERE id = $1", [TENANT_A])).rows[0].erp,
    }));
    expect(lido).toEqual({ role: "attendant", erp: "erp-alpha" });

    await expect(
      withTenant(app, TENANT_A, (c) => c.query("UPDATE users SET role = 'pharmacist' WHERE id = $1", [ATENDENTE_A])),
    ).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("permission denied") });
    await expect(
      withTenant(app, TENANT_A, (c) => c.query("UPDATE tenants SET erp = 'erp-beta' WHERE id = $1", [TENANT_A])),
    ).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("permission denied") });

    const u = await admin.query("SELECT role FROM users WHERE id = $1", [ATENDENTE_A]);
    const t = await admin.query("SELECT erp FROM tenants WHERE id = $1", [TENANT_A]);
    expect(u.rows).toEqual([{ role: "attendant" }]);
    expect(t.rows).toEqual([{ erp: "erp-alpha" }]);
  });
});

describe("withTenant", () => {
  it("recusa tenantId vazio ou só espaços antes de abrir conexão e transação", async () => {
    const novo = criarPoolApp(1);
    try {
      // controle positivo: tenantId válido executa e abre conexão
      expect(await withTenant(novo, TENANT_A, async () => "ok")).toBe("ok");
      expect(novo.totalCount).toBe(1);
      await novo.end();
      const sem = criarPoolApp(1);
      try {
        for (const vazio of ["", "   ", "\t\n"]) {
          await expect(withTenant(sem, vazio, async () => "executou")).rejects.toThrow(/tenantId/);
        }
        expect(sem.totalCount).toBe(0); // nenhuma conexão foi sequer aberta
      } finally {
        await sem.end();
      }
    } finally {
      if (!novo.ended) await novo.end();
    }
  });

  it("quando fn lança erro faz ROLLBACK e relança o erro original", async () => {
    const ok = randomUUID();
    const revertida = randomUUID();
    criadas.push(ok, revertida);
    const ins = "INSERT INTO prescriptions (id, tenant_id, source) VALUES ($1, $2, 'text')";
    const original = new Error("falha-do-teste");

    // controle positivo: sem erro, o INSERT é confirmado
    await withTenant(app, TENANT_A, (c) => c.query(ins, [ok, TENANT_A]));
    await expect(
      withTenant(app, TENANT_A, async (c) => {
        await c.query(ins, [revertida, TENANT_A]);
        throw original;
      }),
    ).rejects.toBe(original);

    const { rows } = await admin.query("SELECT id FROM prescriptions WHERE id = ANY($1::uuid[])", [[ok, revertida]]);
    expect(rows.map((r) => r.id)).toEqual([ok]);
  });
});

describe("Lacuna A: a tabela tenants é isolada", () => {
  it("cada tenant enxerga só a própria linha em tenants, e sem tenant não enxerga nenhuma", async () => {
    const ids = (t: string) =>
      withTenant(app, t, async (c) => (await c.query("SELECT id FROM tenants ORDER BY id")).rows.map((r) => r.id));

    // controle positivo: os dois tenants existem para o admin
    const todos = await admin.query("SELECT id FROM tenants WHERE id = ANY($1::text[]) ORDER BY id", [[TENANT_A, TENANT_B]]);
    expect(todos.rows.map((r) => r.id)).toEqual([TENANT_A, TENANT_B]);

    expect(await ids(TENANT_A)).toEqual([TENANT_A]);
    expect(await ids(TENANT_B)).toEqual([TENANT_B]);
    expect(await contar(app, "SELECT count(*) AS n FROM tenants")).toBe(0);
  });
});

describe("Lacuna B: política com WITH CHECK explícito", () => {
  it("as 5 tabelas têm uma política FOR ALL com USING e WITH CHECK presos a app.tenant_id", async () => {
    const { rows } = await app.query(
      "SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies " +
        "WHERE schemaname = 'public' ORDER BY tablename, policyname",
    );
    // controle positivo: o catálogo é legível e traz as 5 tabelas
    expect(rows.map((r) => r.tablename).sort()).toEqual([...TABELAS].sort());

    for (const r of rows) {
      expect(r.cmd, r.tablename).toBe("ALL");
      expect(r.qual, `${r.tablename} USING`).not.toBeNull();
      expect(r.with_check, `${r.tablename} WITH CHECK`).not.toBeNull();
      expect(r.qual, `${r.tablename} USING`).toContain("current_setting('app.tenant_id'");
      expect(r.with_check, `${r.tablename} WITH CHECK`).toContain("current_setting('app.tenant_id'");
    }
  });
});

describe("Lacuna C: zeleno_app não apaga nada", () => {
  it("DELETE em audit_log, prescriptions, erp_outbox, users e tenants falha com permission denied", async () => {
    const id = await criarReceita(admin, TENANT_A, criadas);
    await admin.query(INS_AUDIT, [TENANT_A, id, FARMACEUTICO_A]);
    await admin.query(INS_OUTBOX, [TENANT_A, id]);

    const alvos = [
      { tabela: "audit_log", onde: "prescription_id = $1", valor: id },
      { tabela: "prescriptions", onde: "id = $1", valor: id },
      { tabela: "erp_outbox", onde: "prescription_id = $1", valor: id },
      { tabela: "users", onde: "id = $1", valor: ATENDENTE_A },
      { tabela: "tenants", onde: "id = $1", valor: TENANT_A },
    ];
    for (const { tabela, onde, valor } of alvos) {
      // controle positivo: o SELECT da mesma linha funciona
      const lida = await withTenant(app, TENANT_A, (c) => contar(c, `SELECT count(*) AS n FROM ${tabela} WHERE ${onde}`, [valor]));
      expect(lida, `SELECT em ${tabela}`).toBe(1);

      await expect(
        withTenant(app, TENANT_A, (c) => c.query(`DELETE FROM ${tabela} WHERE ${onde}`, [valor])),
        `DELETE em ${tabela}`,
      ).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("permission denied") });

      // o admin confere que a linha continua existindo
      expect(await contar(admin, `SELECT count(*) AS n FROM ${tabela} WHERE ${onde}`, [valor]), `${tabela} após DELETE`).toBe(1);
    }
  });
});

describe("Lacuna D: zeleno_app não cria usuário nem tenant", () => {
  it("INSERT em users (novo pharmacist) e em tenants falha com 42501 e nada é criado", async () => {
    const novoUsuario = `u-intruso-${randomUUID()}`;
    const novoTenant = `tenant-intruso-${randomUUID()}`;
    try {
      // controle positivo: o tenant lê os próprios usuários (a tabela é acessível para leitura)
      expect(await withTenant(app, TENANT_A, (c) => contar(c, "SELECT count(*) AS n FROM users"))).toBe(2);

      await expect(
        withTenant(app, TENANT_A, (c) =>
          c.query("INSERT INTO users (id, tenant_id, role) VALUES ($1, $2, 'pharmacist')", [novoUsuario, TENANT_A]),
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        withTenant(app, TENANT_A, (c) =>
          c.query("INSERT INTO tenants (id, name, erp) VALUES ($1, 'Fictícia', 'erp-alpha')", [novoTenant]),
        ),
      ).rejects.toMatchObject({ code: "42501" });

      expect(await contar(admin, "SELECT count(*) AS n FROM users WHERE id = $1", [novoUsuario])).toBe(0);
      expect(await contar(admin, "SELECT count(*) AS n FROM tenants WHERE id = $1", [novoTenant])).toBe(0);
    } finally {
      await admin.query("DELETE FROM users WHERE id = $1", [novoUsuario]);
      await admin.query("DELETE FROM tenants WHERE id = $1", [novoTenant]);
    }
  });
});

describe("Lacuna E: UPDATE cruzado em erp_outbox", () => {
  it("tenant-a altera a própria linha da outbox, mas afeta 0 linhas na de tenant-b", async () => {
    const idA = await criarReceita(admin, TENANT_A, criadas);
    const idB = await criarReceita(admin, TENANT_B, criadas);
    await admin.query(INS_OUTBOX, [TENANT_A, idA]);
    await admin.query(INS_OUTBOX, [TENANT_B, idB]);
    const upd = "UPDATE erp_outbox SET status = 'FAILED', attempts = attempts + 1 WHERE prescription_id = $1";

    // controle positivo: a própria linha é alterada
    const propria = await withTenant(app, TENANT_A, (c) => c.query(upd, [idA]));
    expect(propria.rowCount).toBe(1);
    // negativo: a linha do tenant-b é invisível para o UPDATE
    const alheia = await withTenant(app, TENANT_A, (c) => c.query(upd, [idB]));
    expect(alheia.rowCount).toBe(0);

    const { rows } = await admin.query(
      "SELECT prescription_id, status, attempts FROM erp_outbox WHERE prescription_id = ANY($1::uuid[])",
      [[idA, idB]],
    );
    const por = Object.fromEntries(rows.map((r) => [r.prescription_id, { status: r.status, attempts: r.attempts }]));
    expect(por[idA]).toEqual({ status: "FAILED", attempts: 1 });
    expect(por[idB]).toEqual({ status: "PENDING", attempts: 0 });
  });
});

describe("Lacuna F: tenant_ids() é uma função fechada", () => {
  const OID = "'public.tenant_ids()'::regprocedure";

  it("é SECURITY DEFINER com search_path fixo em pg_catalog, public", async () => {
    // controle positivo: a função existe e responde
    expect((await app.query("SELECT tenant_ids() AS id")).rows.length).toBeGreaterThanOrEqual(2);

    const { rows } = await app.query(`SELECT prosecdef, proconfig FROM pg_proc WHERE oid = ${OID}`);
    expect(rows[0].prosecdef).toBe(true);
    expect(rows[0].proconfig).toContain("search_path=pg_catalog, public");
  });

  it("PUBLIC não tem EXECUTE, mas zeleno_app tem", async () => {
    const { rows } = await app.query(
      `SELECT proacl IS NOT NULL AS tem_acl, ` +
        `(SELECT count(*) FROM aclexplode(proacl) a WHERE a.grantee = 0) AS publicos, ` +
        `has_function_privilege('zeleno_app', ${OID}, 'EXECUTE') AS app_executa ` +
        `FROM pg_proc WHERE oid = ${OID}`,
    );
    expect(rows[0].app_executa).toBe(true); // controle positivo
    expect(rows[0].tem_acl).toBe(true); // ACL nula significaria o padrão: EXECUTE para PUBLIC
    expect(Number(rows[0].publicos)).toBe(0);
  });

  it("devolve só uma coluna de IDs (text), sem outras colunas de tenants", async () => {
    const proc = await app.query(
      `SELECT proretset, prorettype::regtype::text AS tipo, pronargs, proallargtypes FROM pg_proc WHERE oid = ${OID}`,
    );
    expect(proc.rows[0]).toEqual({ proretset: true, tipo: "text", pronargs: 0, proallargtypes: null });

    const res = await app.query("SELECT * FROM tenant_ids()");
    expect(res.fields.length).toBe(1);
    const valores = res.rows.map((r) => Object.values(r)[0]);
    expect(valores).toEqual(expect.arrayContaining([TENANT_A, TENANT_B]));
    for (const v of valores) expect(typeof v).toBe("string");
  });
});
