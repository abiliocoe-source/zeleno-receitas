import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ErpAdapter } from "../src/erp/types.ts";
import { dispatchOnce, type BuscarAdaptador, type LogDoWorker } from "../src/outbox/worker.ts";
import { criarPoolAdmin, criarPoolApp } from "./fixtures/db.ts";
import {
  criarEvento,
  criarReceitaAprovada,
  definirErp,
  espiao,
  lerEvento,
  logEspiao,
} from "./fixtures/outbox.ts";
import { prepararBancoDeTeste } from "./fixtures/preparar-banco.ts";
import { criarCenario, lerExemplo, limparCenario, type Cenario, type TenantDeTeste } from "./fixtures/receitas.ts";

// Worker da outbox contra o Postgres real, com o pool zeleno_app (RLS valendo). Toda rodada é restrita
// (soTenants) aos dois tenants criados no beforeEach: outra rodada de testes no mesmo banco não mexe
// nos eventos daqui, nem esta nos de lá. Cada tenant recebe um nome de ERP único, para o espião dele
// não ver envio de mais ninguém.
let pool: pg.Pool;
let admin: pg.Pool;
let c: Cenario;
let erpA: string;
let erpB: string;

beforeAll(() => {
  prepararBancoDeTeste();
  pool = criarPoolApp();
  admin = criarPoolAdmin();
});
beforeEach(async () => {
  c = await criarCenario(admin);
  erpA = `erp-espiao-${c.a.tenantId}`;
  erpB = `erp-espiao-${c.b.tenantId}`;
  await definirErp(admin, c.a.tenantId, erpA);
  await definirErp(admin, c.b.tenantId, erpB);
});
afterEach(async () => {
  await limparCenario(admin, c);
});
afterAll(async () => {
  await pool.end();
  await admin.end();
});

const buscarEntre =
  (...adaptadores: ErpAdapter[]): BuscarAdaptador =>
  (name) =>
    adaptadores.find((a) => a.name === name);

// Uma rodada do worker só nos tenants do cenário deste teste.
const despachar = (log: LogDoWorker, buscar: BuscarAdaptador) =>
  dispatchOnce(pool, log, buscar, { soTenants: [c.a.tenantId, c.b.tenantId] });

async function pronto(t: TenantDeTeste) {
  const prescriptionId = await criarReceitaAprovada(admin, t);
  const eventId = await criarEvento(admin, t.tenantId, prescriptionId);
  return { prescriptionId, eventId };
}

const vencer = (eventId: string) =>
  admin.query("UPDATE erp_outbox SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [eventId]);

describe("entrega com sucesso", () => {
  it("marca o evento DELIVERED com attempts 1 e envia os dados da receita com o id do evento como chave", async () => {
    const { prescriptionId, eventId } = await pronto(c.a);
    const a = espiao(erpA);

    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios).toEqual([{ receita: { prescriptionId, dados: lerExemplo(1).json }, chave: eventId }]);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });

  it("não reenvia um evento já DELIVERED, mesmo com next_attempt_at vencido", async () => {
    const { eventId } = await pronto(c.a);
    const a = espiao(erpA);
    await despachar(logEspiao().log, buscarEntre(a.adaptador));
    expect(a.envios).toHaveLength(1);

    await vencer(eventId);
    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios).toHaveLength(1);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });
});

describe("falha e nova tentativa", () => {
  it.each([
    { falha: 1, segundos: 2 },
    { falha: 2, segundos: 4 },
    { falha: 3, segundos: 8 },
    { falha: 4, segundos: 16 },
  ])("depois da falha número $falha o evento fica PENDING e agendado para dali a $segundos s", async ({ falha, segundos }) => {
    const { eventId } = await pronto(c.a);
    await admin.query("UPDATE erp_outbox SET attempts = $2 WHERE id = $1", [eventId, falha - 1]);
    const a = espiao(erpA, new Error("erp fora do ar"));

    const antes = (await admin.query<{ t: string }>("SELECT clock_timestamp()::text AS t")).rows[0]!.t;
    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios).toHaveLength(1);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "PENDING", attempts: falha });
    // O relógio é o do banco: o agendamento cai entre (antes + espera) e (agora + espera).
    const r = await admin.query<{ na_janela: boolean }>(
      `SELECT next_attempt_at BETWEEN $2::timestamptz + make_interval(secs => $3)
                                 AND clock_timestamp() + make_interval(secs => $3) AS na_janela
       FROM erp_outbox WHERE id = $1`,
      [eventId, antes, segundos],
    );
    expect(r.rows).toEqual([{ na_janela: true }]);
  });

  it("na 5ª falha o evento vira FAILED e não é mais pego, nem com next_attempt_at vencido", async () => {
    const { eventId } = await pronto(c.a);
    const a = espiao(erpA, new Error("erp fora do ar"));
    const buscar = buscarEntre(a.adaptador);

    for (let n = 1; n <= 4; n++) {
      await vencer(eventId);
      await despachar(logEspiao().log, buscar);
      expect(await lerEvento(admin, eventId)).toEqual({ status: "PENDING", attempts: n });
    }
    await vencer(eventId);
    await despachar(logEspiao().log, buscar);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "FAILED", attempts: 5 });
    expect(a.envios).toHaveLength(5);

    // controle positivo na mesma rodada: um evento novo do mesmo tenant ainda é tentado
    const novo = await pronto(c.a);
    await vencer(eventId);
    await despachar(logEspiao().log, buscar);

    expect(a.envios.map((e) => e.chave).slice(5)).toEqual([novo.eventId]);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "FAILED", attempts: 5 });
  });

  it("usa a mesma chave de idempotência em todas as tentativas do mesmo evento", async () => {
    const { eventId } = await pronto(c.a);
    const ruim = espiao(erpA, new Error("timeout depois de o ERP receber"));
    await despachar(logEspiao().log, buscarEntre(ruim.adaptador));
    await vencer(eventId);
    const bom = espiao(erpA);
    await despachar(logEspiao().log, buscarEntre(bom.adaptador));

    expect([...ruim.envios, ...bom.envios].map((e) => e.chave)).toEqual([eventId, eventId]);
    expect(await lerEvento(admin, eventId)).toEqual({ status: "DELIVERED", attempts: 2 });
  });
});

describe("o que o worker pega", () => {
  it("não pega evento com next_attempt_at no futuro, e pega o vencido do mesmo tenant", async () => {
    const futuro = await pronto(c.a);
    const vencido = await pronto(c.a);
    await admin.query("UPDATE erp_outbox SET next_attempt_at = now() + interval '1 hour' WHERE id = $1", [futuro.eventId]);
    const a = espiao(erpA);

    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios.map((e) => e.chave)).toEqual([vencido.eventId]);
    expect(await lerEvento(admin, futuro.eventId)).toEqual({ status: "PENDING", attempts: 0 });
    expect(await lerEvento(admin, vencido.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });

  it("não pega evento de outro event_type, e pega o de prescription.approved", async () => {
    const receitaOutra = await criarReceitaAprovada(admin, c.a);
    const outro = await criarEvento(admin, c.a.tenantId, receitaOutra, "prescription.outro");
    const certo = await pronto(c.a);
    const a = espiao(erpA);

    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios.map((e) => e.chave)).toEqual([certo.eventId]);
    expect(await lerEvento(admin, outro)).toEqual({ status: "PENDING", attempts: 0 });
  });

  it("pega no máximo 10 eventos por tenant por rodada, e o lote de um tenant não consome o do outro", async () => {
    const deA = [];
    for (let i = 0; i < 12; i++) deA.push(await pronto(c.a));
    for (let i = 0; i < 3; i++) await pronto(c.b);
    const a = espiao(erpA);
    const b = espiao(erpB);
    const buscar = buscarEntre(a.adaptador, b.adaptador);

    await despachar(logEspiao().log, buscar);
    expect(a.envios).toHaveLength(10);
    expect(b.envios).toHaveLength(3);
    const r = await admin.query<{ status: string; attempts: number; n: number }>(
      "SELECT status, attempts, count(*)::int AS n FROM erp_outbox WHERE tenant_id = $1 GROUP BY 1, 2 ORDER BY 1",
      [c.a.tenantId],
    );
    expect(r.rows).toEqual([
      { status: "DELIVERED", attempts: 1, n: 10 },
      { status: "PENDING", attempts: 0, n: 2 },
    ]);

    await despachar(logEspiao().log, buscar);
    expect(a.envios.map((e) => e.chave).sort()).toEqual(deA.map((e) => e.eventId).sort());
    expect(b.envios).toHaveLength(3);
  });

  it("pula a linha travada por outra conexão (FOR UPDATE SKIP LOCKED), sem esperar por ela, e a entrega depois de solta", async () => {
    const travado = await pronto(c.a);
    const livre = await pronto(c.a);
    const a = espiao(erpA);
    const buscar = buscarEntre(a.adaptador);
    const outra = await admin.connect();
    let rodada: Promise<void> | undefined;
    try {
      await outra.query("BEGIN");
      await outra.query("SELECT 1 FROM erp_outbox WHERE id = $1 FOR UPDATE", [travado.eventId]);

      rodada = despachar(logEspiao().log, buscar);
      let relogio: NodeJS.Timeout | undefined;
      const fim = await Promise.race([
        rodada.then(() => "terminou com a linha travada"),
        new Promise<string>((ok) => {
          relogio = setTimeout(() => ok("ficou esperando a trava"), 3000);
        }),
      ]);
      clearTimeout(relogio);

      expect(fim).toBe("terminou com a linha travada");
      expect(a.envios.map((e) => e.chave)).toEqual([livre.eventId]);
      expect(await lerEvento(admin, travado.eventId)).toEqual({ status: "PENDING", attempts: 0 });
    } finally {
      await outra.query("ROLLBACK");
      outra.release();
      await rodada;
    }

    await despachar(logEspiao().log, buscar);
    expect(await lerEvento(admin, travado.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });
});

describe("só sai receita aprovada", () => {
  it.each([
    { caso: "sem approved_by nem approved_at", set: "status = 'PENDING_REVIEW', approved_by = NULL, approved_at = NULL" },
    { caso: "sem approved_by", set: "status = 'PENDING_REVIEW', approved_by = NULL" },
    { caso: "sem approved_at", set: "status = 'PENDING_REVIEW', approved_at = NULL" },
  ])("não envia a receita $caso, mesmo com evento na outbox, e conta a tentativa", async ({ set }) => {
    const semAprovacao = await pronto(c.a);
    await admin.query(`UPDATE prescriptions SET ${set} WHERE id = $1`, [semAprovacao.prescriptionId]);
    const aprovada = await pronto(c.a);
    const a = espiao(erpA);

    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios.map((e) => e.chave)).toEqual([aprovada.eventId]);
    expect(await lerEvento(admin, semAprovacao.eventId)).toEqual({ status: "PENDING", attempts: 1 });
    expect(await lerEvento(admin, aprovada.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });

  // O banco permite autor e data preenchidos em receita que não está APPROVED: o status também decide.
  it.each(["REJECTED", "PENDING_REVIEW"])(
    "não envia a receita em %s, mesmo que approved_by e approved_at estejam preenchidos",
    async (status) => {
      const naoAprovada = await pronto(c.a);
      await admin.query("UPDATE prescriptions SET status = $2 WHERE id = $1", [naoAprovada.prescriptionId, status]);
      const aprovada = await pronto(c.a);
      const a = espiao(erpA);

      await despachar(logEspiao().log, buscarEntre(a.adaptador));

      expect(a.envios.map((e) => e.chave)).toEqual([aprovada.eventId]);
      expect(await lerEvento(admin, naoAprovada.eventId)).toEqual({ status: "PENDING", attempts: 1 });
      expect(await lerEvento(admin, aprovada.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
    },
  );

  it("não envia receita aprovada cujos dados extraídos não passam no schema", async () => {
    const invalida = await pronto(c.a);
    await admin.query("UPDATE prescriptions SET extracted = '{}'::jsonb WHERE id = $1", [invalida.prescriptionId]);
    const valida = await pronto(c.a);
    const a = espiao(erpA);

    await despachar(logEspiao().log, buscarEntre(a.adaptador));

    expect(a.envios.map((e) => e.chave)).toEqual([valida.eventId]);
    expect(await lerEvento(admin, invalida.eventId)).toEqual({ status: "PENDING", attempts: 1 });
  });
});

describe("tenants", () => {
  it("entrega a receita de cada tenant ao adaptador do erp dele, e a nenhum outro", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const a = espiao(erpA);
    const b = espiao(erpB);

    await despachar(logEspiao().log, buscarEntre(a.adaptador, b.adaptador));

    expect(a.envios.map((e) => [e.receita.prescriptionId, e.chave])).toEqual([[doA.prescriptionId, doA.eventId]]);
    expect(b.envios.map((e) => [e.receita.prescriptionId, e.chave])).toEqual([[doB.prescriptionId, doB.eventId]]);
  });

  it("ERP desconhecido conta a tentativa no tenant dele, e o outro tenant é entregue", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const b = espiao(erpB);

    await despachar(logEspiao().log, buscarEntre(b.adaptador));

    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "PENDING", attempts: 1 });
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(b.envios.map((e) => e.chave)).toEqual([doB.eventId]);
  });

  it("o adaptador de um tenant falhando não impede a entrega do outro", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const a = espiao(erpA, new Error("erp fora do ar"));
    const b = espiao(erpB);

    await despachar(logEspiao().log, buscarEntre(a.adaptador, b.adaptador));

    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "PENDING", attempts: 1 });
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });

  it("uma exceção no despacho inteiro de um tenant é contida: o evento dele fica intacto, o outro é entregue e o log leva só o tenantId", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const b = espiao(erpB);
    const { log, doTenant } = logEspiao();
    const buscar: BuscarAdaptador = (name) => {
      if (name === erpA) throw new Error("MENSAGEM_SECRETA_DO_DESPACHO");
      return name === erpB ? b.adaptador : undefined;
    };

    await despachar(log, buscar);

    expect(doTenant(c.a.tenantId)).toEqual([
      { nivel: "error", campos: { tenantId: c.a.tenantId }, mensagem: "despacho do tenant falhou" },
    ]);
    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "PENDING", attempts: 0 });
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });
});

describe("escopo da rodada (soTenants)", () => {
  it("com soTenants só do tenant A, entrega o evento de A e deixa o de B intocado; a rodada seguinte só do B entrega o de B", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const a = espiao(erpA);
    const b = espiao(erpB);
    const buscar = buscarEntre(a.adaptador, b.adaptador);

    await dispatchOnce(pool, logEspiao().log, buscar, { soTenants: [c.a.tenantId] });

    expect(a.envios.map((e) => e.chave)).toEqual([doA.eventId]);
    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(b.envios).toEqual([]);
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "PENDING", attempts: 0 });

    // controle positivo: o evento de B estava pronto e vencido; a rodada do B o entrega
    await dispatchOnce(pool, logEspiao().log, buscar, { soTenants: [c.b.tenantId] });

    expect(b.envios.map((e) => e.chave)).toEqual([doB.eventId]);
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(a.envios).toHaveLength(1);
  });

  it("com soTenants vazio não despacha nada, e a rodada dos dois tenants entrega ambos", async () => {
    const doA = await pronto(c.a);
    const doB = await pronto(c.b);
    const a = espiao(erpA);
    const b = espiao(erpB);
    const buscar = buscarEntre(a.adaptador, b.adaptador);

    await dispatchOnce(pool, logEspiao().log, buscar, { soTenants: [] });

    expect([a.envios, b.envios]).toEqual([[], []]);
    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "PENDING", attempts: 0 });
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "PENDING", attempts: 0 });

    // controle positivo: os mesmos eventos, na rodada dos dois tenants
    await despachar(logEspiao().log, buscar);

    expect(await lerEvento(admin, doA.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
    expect(await lerEvento(admin, doB.eventId)).toEqual({ status: "DELIVERED", attempts: 1 });
  });
});

describe("logs do worker: só IDs", () => {
  const MENSAGEM_DO_ERP = "MENSAGEM_SECRETA_DO_ERP";
  const { patient } = lerExemplo(1).json;
  const proibidos: string[] = [patient.name, patient.cpf, patient.cpf.replace(/\D/g, ""), patient.birthDate, MENSAGEM_DO_ERP];
  const erroComDados = () =>
    new Error(`${MENSAGEM_DO_ERP}: pedido de ${patient.name}, CPF ${patient.cpf} (${patient.cpf.replace(/\D/g, "")}), ${patient.birthDate}`);

  it.each([
    { desfecho: "entregue", tentativasAntes: 0, falha: false, nivel: "info", mensagem: "entregue" },
    { desfecho: "reagendado", tentativasAntes: 0, falha: true, nivel: "warn", mensagem: "nova tentativa agendada" },
    { desfecho: "FAILED", tentativasAntes: 4, falha: true, nivel: "error", mensagem: "entrega falhou em definitivo" },
  ])(
    "o log de evento $desfecho tem exatamente tenantId, prescriptionId, eventId e erp, sem paciente nem a mensagem do adaptador",
    async ({ tentativasAntes, falha, nivel, mensagem }) => {
      const { prescriptionId, eventId } = await pronto(c.a);
      await admin.query("UPDATE erp_outbox SET attempts = $2 WHERE id = $1", [eventId, tentativasAntes]);
      const a = espiao(erpA, falha ? erroComDados() : undefined);
      const { log, doTenant } = logEspiao();

      await despachar(log, buscarEntre(a.adaptador));

      expect(a.envios).toHaveLength(1); // controle: o adaptador foi mesmo chamado, com os dados em mãos
      // toStrictEqual: nenhuma chave a mais (nem err, nem dados), e uma linha só para o evento.
      expect(doTenant(c.a.tenantId)).toStrictEqual([
        { nivel, campos: { tenantId: c.a.tenantId, prescriptionId, eventId, erp: erpA }, mensagem },
      ]);
      const saida = JSON.stringify(doTenant(c.a.tenantId));
      expect(proibidos.map((p) => saida.includes(p))).toEqual(proibidos.map(() => false));
    },
  );
});
