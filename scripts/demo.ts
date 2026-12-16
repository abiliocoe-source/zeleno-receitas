// Uso: docker compose exec api npm run demo
// Percorre o fluxo completo contra a API no ar, com os usuários fictícios de db/seed.sql.
// Imprime só IDs, status, nome do ERP e tentativas: nunca os dados extraídos nem os tokens.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validarJwtSecret } from "../src/auth/secret.ts";
import { assinarToken, chaveDoSegredo } from "../src/auth/token.ts";
import type { Auth } from "../src/auth/tipos.ts";

const API = process.env.DEMO_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`;
const ESPERA_MAXIMA_MS = 30_000;

// A demo assina tokens de farmacêutico e aprova receitas: só em desenvolvimento e contra esta máquina.
if (process.env.NODE_ENV !== "development" || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(API).hostname)) {
  console.error("A demo só roda com NODE_ENV=development e contra uma API em localhost.");
  process.exit(2);
}

const chave = chaveDoSegredo(validarJwtSecret(process.env.JWT_SECRET));

const farmacias = [
  {
    nome: "Farmácia A",
    exemplo: 1,
    farm: { userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" },
    atend: { userId: "u-atend-a", tenantId: "tenant-a", role: "attendant" },
  },
  {
    nome: "Farmácia B",
    exemplo: 2,
    farm: { userId: "u-farm-b", tenantId: "tenant-b", role: "pharmacist" },
    atend: { userId: "u-atend-b", tenantId: "tenant-b", role: "attendant" },
  },
] as const;

class Falha extends Error {}

type Resposta = {
  codigo: number;
  json: { id?: string; status?: string; erp?: { name: string; status: string; attempts: number } | null };
};

async function chamar(quem: Auth, metodo: string, caminho: string, envio?: object): Promise<Resposta> {
  const r = await fetch(API + caminho, {
    method: metodo,
    headers: {
      authorization: `Bearer ${await assinarToken(quem, chave)}`,
      ...(envio ? { "content-type": "application/json" } : {}),
    },
    ...(envio ? { body: JSON.stringify(envio) } : {}),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new Falha(`a API não respondeu em ${API}. Ela está no ar?`);
  });
  return { codigo: r.status, json: (await r.json().catch(() => ({}))) as Resposta["json"] };
}

function esperar(etapa: string, resposta: Resposta, codigo: number): void {
  if (resposta.codigo !== codigo) throw new Falha(`${etapa}: esperava HTTP ${codigo} e veio ${resposta.codigo}`);
}

async function esperarEntrega(quem: Auth, id: string) {
  const limite = Date.now() + ESPERA_MAXIMA_MS;
  while (Date.now() < limite) {
    const r = await chamar(quem, "GET", `/prescriptions/${id}`);
    esperar("consulta da entrega", r, 200);
    if (r.json.erp?.status === "SENT") return r.json.erp;
    if (r.json.erp?.status === "FAILED") throw new Falha("o worker desistiu da entrega (FAILED)");
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Falha(`a receita não chegou ao ERP em ${ESPERA_MAXIMA_MS / 1000}s. O worker está ligado?`);
}

try {
  const ids: string[] = [];
  for (const f of farmacias) {
    console.log(`\n== ${f.nome} (${f.farm.tenantId})`);
    const texto = readFileSync(join(import.meta.dirname, "..", "test", "fixtures", `receita-exemplo-${f.exemplo}.txt`), "utf8");

    const criada = await chamar(f.atend, "POST", "/prescriptions", { text: texto });
    esperar("envio da receita", criada, 201);
    const id = criada.json.id!;
    ids.push(id);
    console.log(`1. Atendente enviou a receita ${id}: ${criada.json.status}`);

    const antes = await chamar(f.atend, "GET", `/prescriptions/${id}`);
    esperar("consulta antes de aprovar", antes, 200);
    if (antes.json.erp !== null) throw new Falha("a receita tinha entrega ao ERP antes de ser aprovada");
    console.log("2. Antes da aprovação não há nada para o ERP");

    esperar("aprovação pelo atendente", await chamar(f.atend, "POST", `/prescriptions/${id}/approve`), 403);
    console.log("3. Atendente tentou aprovar: recusado (403)");

    const aprovada = await chamar(f.farm, "POST", `/prescriptions/${id}/approve`);
    esperar("aprovação pelo farmacêutico", aprovada, 200);
    console.log(`4. Farmacêutico aprovou: ${aprovada.json.status}`);

    const erp = await esperarEntrega(f.farm, id);
    console.log(`5. O worker entregou ao ${erp.name}: ${erp.status}, tentativas: ${erp.attempts}`);
  }

  console.log("\n== Isolamento");
  esperar("leitura entre farmácias", await chamar(farmacias[1].farm, "GET", `/prescriptions/${ids[0]}`), 404);
  console.log(`A Farmácia B tentou ler a receita ${ids[0]} da Farmácia A: não encontrada (404)`);
  console.log("\nDemo concluída.");
} catch (err) {
  // Só as mensagens escritas aqui em cima: um erro qualquer poderia citar o conteúdo de uma resposta.
  console.error(`\nA demo parou: ${err instanceof Falha ? err.message : "erro inesperado"}`);
  process.exitCode = 1;
}
