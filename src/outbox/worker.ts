import type pg from "pg";
import { withTenant } from "../db/withTenant.ts";
import { getErpAdapter } from "../erp/registry.ts";
import type { ErpAdapter } from "../erp/types.ts";
import { ExtractedPrescription } from "../prescriptions/schema.ts";
import { STATUS_QUE_VAI_AO_ERP } from "../prescriptions/status.ts";

export const MAX_TENTATIVAS = 5;
const LOTE = 10;
const INTERVALO_MS = 2000;

// Espera depois da n-ésima falha: 2s, 4s, 8s, 16s. Na 5ª não há espera: o evento vira FAILED.
export function esperaEmSegundos(tentativas: number): number {
  return 2 ** tentativas;
}

type Metodo = (campos: Record<string, string>, mensagem: string) => void;
export type LogDoWorker = { info: Metodo; warn: Metodo; error: Metodo };
export type BuscarAdaptador = (name: string) => ErpAdapter | undefined;

type Evento = { id: string; prescription_id: string; attempts: number };
type Resultado = { evento: Evento; erp: string; status: "DELIVERED" | "PENDING" | "FAILED" };

async function entregar(
  client: pg.PoolClient,
  evento: Evento,
  adaptador: ErpAdapter | undefined,
): Promise<boolean> {
  // Só sai daqui receita que está aprovada agora, com autor e data, mesmo que exista evento na outbox.
  const r = await client.query<{ extracted: unknown }>(
    `SELECT extracted FROM prescriptions
     WHERE id = $1 AND status = $2 AND approved_by IS NOT NULL AND approved_at IS NOT NULL`,
    [evento.prescription_id, STATUS_QUE_VAI_AO_ERP],
  );
  const dados = ExtractedPrescription.safeParse(r.rows[0]?.extracted);
  if (!adaptador || !dados.success) return false;
  try {
    await adaptador.send({ prescriptionId: evento.prescription_id, dados: dados.data }, evento.id);
    return true;
  } catch {
    // O erro do adaptador é descartado de propósito: a mensagem pode citar o pedido (nome, CPF).
    return false;
  }
}

function despacharTenant(pool: pg.Pool, tenantId: string, buscar: BuscarAdaptador): Promise<Resultado[]> {
  return withTenant(pool, tenantId, async (client) => {
    const eventos = await client.query<Evento>(
      `SELECT id, prescription_id, attempts FROM erp_outbox
       WHERE status = 'PENDING' AND event_type = 'prescription.approved' AND next_attempt_at <= now()
       ORDER BY next_attempt_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [LOTE],
    );
    if (eventos.rows.length === 0) return [];

    const t = await client.query<{ erp: string }>("SELECT erp FROM tenants WHERE id = $1", [tenantId]);
    const erp = t.rows[0]!.erp;
    const adaptador = buscar(erp);

    const resultados: Resultado[] = [];
    for (const evento of eventos.rows) {
      const tentativas = evento.attempts + 1;
      const status = (await entregar(client, evento, adaptador))
        ? "DELIVERED"
        : tentativas >= MAX_TENTATIVAS
          ? "FAILED"
          : "PENDING";
      await client.query(
        `UPDATE erp_outbox
         SET status = $2, attempts = $3,
             next_attempt_at = CASE WHEN $2 = 'PENDING'
               THEN clock_timestamp() + make_interval(secs => $4) ELSE next_attempt_at END
         WHERE id = $1`,
        [evento.id, status, tentativas, esperaEmSegundos(tentativas)],
      );
      resultados.push({ evento, erp, status });
    }
    return resultados;
  });
}

// soTenants restringe a rodada a esses tenants (os testes usam para não despachar eventos de outra
// rodada da suíte no mesmo banco). Sem ele, a rodada varre todos, como no worker de produção.
export type OpcoesDoDespacho = { soTenants?: readonly string[] };

export async function dispatchOnce(
  pool: pg.Pool,
  log: LogDoWorker,
  buscar: BuscarAdaptador = getErpAdapter,
  { soTenants }: OpcoesDoDespacho = {},
): Promise<void> {
  // tenant_ids() devolve só IDs e roda fora da RLS de propósito; todo o resto é dentro de withTenant.
  const { rows } = await pool.query<{ id: string }>("SELECT tenant_ids AS id FROM tenant_ids()");
  const alvo = soTenants ? rows.filter((r) => soTenants.includes(r.id)) : rows;
  for (const { id: tenantId } of alvo) {
    let resultados: Resultado[];
    try {
      resultados = await despacharTenant(pool, tenantId, buscar);
    } catch {
      // Um tenant com problema não para os outros. Sem o erro no log: só IDs.
      log.error({ tenantId }, "despacho do tenant falhou");
      continue;
    }
    // Depois do COMMIT: o log não anuncia entrega que a transação desfez.
    for (const { evento, erp, status } of resultados) {
      const ids = { tenantId, prescriptionId: evento.prescription_id, eventId: evento.id, erp };
      if (status === "DELIVERED") log.info(ids, "entregue");
      else if (status === "FAILED") log.error(ids, "entrega falhou em definitivo");
      else log.warn(ids, "nova tentativa agendada");
    }
  }
}

// Roda dispatchOnce a cada 2 s. O próximo timer só é armado quando a rodada acaba: não há sobreposição.
// A função devolvida para o worker e espera a rodada em andamento (antes de fechar o pool).
export function iniciarWorker(pool: pg.Pool, log: LogDoWorker): () => Promise<void> {
  let parado = false;
  let timer: NodeJS.Timeout | undefined;
  let rodada: Promise<void> = Promise.resolve();

  const agendar = () => {
    timer = setTimeout(() => {
      rodada = dispatchOnce(pool, log)
        .catch(() => log.error({}, "rodada do worker falhou"))
        .finally(() => {
          if (!parado) agendar();
        });
    }, INTERVALO_MS);
  };
  agendar();

  return async () => {
    parado = true;
    clearTimeout(timer);
    await rodada;
  };
}
