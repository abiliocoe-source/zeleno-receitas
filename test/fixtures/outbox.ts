import type pg from "pg";
import type { ErpAdapter, ReceitaParaErp } from "../../src/erp/types.ts";
import type { LogDoWorker } from "../../src/outbox/worker.ts";
import { lerExemplo, type TenantDeTeste } from "./receitas.ts";

// Setup e conferência da outbox pelo admin. A rota de aprovação não está nesta branch: a aprovação
// é gravada aqui direto no banco. Nada disto serve para provar isolamento.

export async function criarReceitaAprovada(admin: pg.Pool, t: TenantDeTeste): Promise<string> {
  const r = await admin.query<{ id: string }>(
    `INSERT INTO prescriptions (tenant_id, source, extracted, status, approved_by, approved_at)
     VALUES ($1, 'text', $2, 'APPROVED', $3, now()) RETURNING id`,
    [t.tenantId, JSON.stringify(lerExemplo(1).json), t.farm.userId],
  );
  return r.rows[0]!.id;
}

export async function aprovar(admin: pg.Pool, t: TenantDeTeste, prescriptionId: string): Promise<void> {
  await admin.query("UPDATE prescriptions SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1", [
    prescriptionId,
    t.farm.userId,
  ]);
}

export async function criarEvento(
  admin: pg.Pool,
  tenantId: string,
  prescriptionId: string,
  eventType = "prescription.approved",
): Promise<string> {
  const r = await admin.query<{ id: string }>(
    "INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, $3) RETURNING id",
    [tenantId, prescriptionId, eventType],
  );
  return r.rows[0]!.id;
}

export type EstadoDoEvento = { status: string; attempts: number };

export async function lerEvento(admin: pg.Pool, id: string): Promise<EstadoDoEvento> {
  const r = await admin.query<EstadoDoEvento>("SELECT status, attempts FROM erp_outbox WHERE id = $1", [id]);
  return r.rows[0]!;
}

export async function definirErp(admin: pg.Pool, tenantId: string, erp: string): Promise<void> {
  await admin.query("UPDATE tenants SET erp = $2 WHERE id = $1", [tenantId, erp]);
}

// Adaptador espião: guarda o que recebeu e pode ser mandado falhar.
export function espiao(name: string, erro?: Error) {
  const envios: { receita: ReceitaParaErp; chave: string }[] = [];
  const adaptador: ErpAdapter = {
    name,
    async send(receita, chave) {
      envios.push({ receita, chave });
      if (erro) throw erro;
    },
  };
  return { adaptador, envios };
}

// Logger que guarda nível, campos e mensagem exatamente como o worker os passou.
export function logEspiao() {
  const linhas: { nivel: "info" | "warn" | "error"; campos: Record<string, string>; mensagem: string }[] = [];
  const metodo =
    (nivel: "info" | "warn" | "error") =>
    (campos: Record<string, string>, mensagem: string): void => {
      linhas.push({ nivel, campos, mensagem });
    };
  const log: LogDoWorker = { info: metodo("info"), warn: metodo("warn"), error: metodo("error") };
  return { log, linhas, doTenant: (id: string) => linhas.filter((l) => l.campos.tenantId === id) };
}
