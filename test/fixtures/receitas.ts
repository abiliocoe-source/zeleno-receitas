import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import type { Auth } from "../../src/auth/tipos.ts";
import { assinarToken } from "../../src/auth/token.ts";
import { chaveTeste } from "./auth.ts";

// Ajudantes dos testes de recebimento de receitas. Só dados FICTÍCIOS (test/fixtures/receita-exemplo-*).
export const PASTA_FIXTURES = dirname(fileURLToPath(import.meta.url));

export type Exemplo = { txt: string; json: any; pdf: Buffer };

export function lerExemplo(n: 1 | 2): Exemplo {
  const base = join(PASTA_FIXTURES, `receita-exemplo-${n}`);
  return {
    txt: readFileSync(`${base}.txt`, "utf8"),
    json: JSON.parse(readFileSync(`${base}.json`, "utf8")),
    pdf: readFileSync(`${base}.pdf`),
  };
}

// Dois tenants com ID único por teste (nada de contar linhas de outros testes).
export type TenantDeTeste = { tenantId: string; farm: Auth; atend: Auth };
export type Cenario = { a: TenantDeTeste; b: TenantDeTeste };

export async function criarCenario(admin: pg.Pool): Promise<Cenario> {
  const sufixo = randomUUID().slice(0, 8);
  const montar = async (letra: string): Promise<TenantDeTeste> => {
    const tenantId = `t-rec-${letra}-${sufixo}`;
    await admin.query("INSERT INTO tenants (id, name, erp) VALUES ($1, $2, 'erp-alpha')", [tenantId, `Farmácia ${tenantId}`]);
    const farm: Auth = { userId: `u-farm-${letra}-${sufixo}`, tenantId, role: "pharmacist" };
    const atend: Auth = { userId: `u-atend-${letra}-${sufixo}`, tenantId, role: "attendant" };
    for (const u of [farm, atend]) {
      await admin.query("INSERT INTO users (id, tenant_id, role) VALUES ($1, $2, $3)", [u.userId, tenantId, u.role]);
    }
    return { tenantId, farm, atend };
  };
  return { a: await montar("a"), b: await montar("b") };
}

// Apaga só o que o teste criou (tenants de ID único), filhos primeiro.
export async function limparCenario(admin: pg.Pool, c: Cenario): Promise<void> {
  const ids = [c.a.tenantId, c.b.tenantId];
  await admin.query("DELETE FROM erp_outbox WHERE tenant_id = ANY($1::text[])", [ids]);
  await admin.query("DELETE FROM audit_log WHERE tenant_id = ANY($1::text[])", [ids]);
  await admin.query("DELETE FROM prescriptions WHERE tenant_id = ANY($1::text[])", [ids]);
  await admin.query("DELETE FROM users WHERE tenant_id = ANY($1::text[])", [ids]);
  await admin.query("DELETE FROM tenants WHERE id = ANY($1::text[])", [ids]);
}

export const cabecalho = async (auth: Auth): Promise<{ authorization: string }> => ({
  authorization: `Bearer ${await assinarToken(auth, chaveTeste)}`,
});

// Contagens feitas pelo admin (só conferência de estado; nunca prova de isolamento).
export async function contar(admin: pg.Pool, tabela: "prescriptions" | "audit_log", tenantId: string): Promise<number> {
  const r = await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${tabela} WHERE tenant_id = $1`, [tenantId]);
  return Number(r.rows[0]!.n);
}

// Corpo multipart montado à mão (Buffer) para app.inject.
export type ParteMultipart = { campo: string; arquivo: string; tipo: string; conteudo: Buffer };

export function multipart(partes: ParteMultipart[]): { payload: Buffer; headers: Record<string, string> } {
  const fronteira = `----zeleno-teste-${randomUUID()}`;
  const blocos: Buffer[] = [];
  for (const p of partes) {
    blocos.push(
      Buffer.from(
        `--${fronteira}\r\nContent-Disposition: form-data; name="${p.campo}"; filename="${p.arquivo}"\r\nContent-Type: ${p.tipo}\r\n\r\n`,
      ),
      p.conteudo,
      Buffer.from("\r\n"),
    );
  }
  blocos.push(Buffer.from(`--${fronteira}--\r\n`));
  return { payload: Buffer.concat(blocos), headers: { "content-type": `multipart/form-data; boundary=${fronteira}` } };
}

export const multipartPdf = (conteudo: Buffer, campo = "file") =>
  multipart([{ campo, arquivo: "receita.pdf", tipo: "application/pdf", conteudo }]);

// Captura do log (mesmo estilo de test/logs.test.ts).
export function capturaDeLog() {
  const linhas: string[] = [];
  let resto = "";
  const stream = new Writable({
    write(chunk, _enc, cb) {
      resto += chunk.toString();
      const partes = resto.split("\n");
      resto = partes.pop() ?? "";
      linhas.push(...partes.filter((l) => l.trim() !== ""));
      cb();
    },
  });
  return {
    stream,
    linhas,
    tudo: () => linhas.join("\n"),
    json: () => linhas.map((l) => JSON.parse(l) as Record<string, any>),
  };
}
