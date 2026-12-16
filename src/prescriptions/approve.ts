import type pg from "pg";
import type { Auth, Papel } from "../auth/tipos.ts";
import { withTenant } from "../db/withTenant.ts";
import { ErroDeNegocio } from "../erros.ts";
import { STATUS } from "./status.ts";

export type ResultadoDaAprovacao =
  | { kind: "approved"; id: string; status: string }
  | { kind: "not_found" }
  | { kind: "conflict" };

export function exigirFarmaceutico(role: Papel): void {
  if (role !== "pharmacist") {
    throw new ErroDeNegocio(403, "forbidden", "Só farmacêutico pode aprovar receitas");
  }
}

// Único lugar que leva uma receita a APPROVED. Não chama o ERP: status, auditoria e evento na outbox
// são gravados na mesma transação, e quem entrega é o worker.
export async function approvePrescription(
  pool: pg.Pool,
  auth: Auth,
  prescriptionId: string,
): Promise<ResultadoDaAprovacao> {
  exigirFarmaceutico(auth.role);

  return withTenant(pool, auth.tenantId, async (client): Promise<ResultadoDaAprovacao> => {
    // O status no WHERE é a guarda contra corrida: quem espera o lock reavalia e não acha a linha.
    const atualizada = await client.query<{ id: string; status: string }>(
      `UPDATE prescriptions SET status = $2, approved_by = $3, approved_at = now()
       WHERE id = $1 AND status = $4
       RETURNING id, status`,
      [prescriptionId, STATUS.APPROVED, auth.userId, STATUS.PENDING_REVIEW],
    );
    const linha = atualizada.rows[0];
    if (!linha) {
      // Inexistente (ou de outro tenant, escondida pela RLS) é 404; existente em outro status é 409.
      const existe = await client.query("SELECT 1 FROM prescriptions WHERE id = $1", [prescriptionId]);
      return existe.rows.length === 0 ? { kind: "not_found" } : { kind: "conflict" };
    }

    await client.query(
      "INSERT INTO audit_log (tenant_id, prescription_id, actor_id, action) VALUES ($1, $2, $3, $4)",
      [auth.tenantId, linha.id, auth.userId, "PRESCRIPTION_APPROVED"],
    );
    await client.query(
      "INSERT INTO erp_outbox (tenant_id, prescription_id, event_type) VALUES ($1, $2, $3)",
      [auth.tenantId, linha.id, "prescription.approved"],
    );
    return { kind: "approved", id: linha.id, status: linha.status };
  });
}
