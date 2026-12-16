import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ExtractedPrescription } from "./schema.ts";

// Monta o catálogo do MockExtractor a partir dos JSONs "receita-exemplo-*.json" de uma pasta
// (em desenvolvimento: test/fixtures). A chave vem do próprio JSON (CRM), e cada JSON precisa
// passar no schema. Pasta sem JSONs devolve catálogo vazio (o mock então não reconhece nada).
export function carregarCatalogo(pasta: string): Map<string, unknown> {
  const catalogo = new Map<string, unknown>();
  let arquivos: string[];
  try {
    arquivos = readdirSync(pasta).filter((f) => /^receita-exemplo-.*\.json$/.test(f)).sort();
  } catch {
    return catalogo;
  }
  for (const arquivo of arquivos) {
    const dados = ExtractedPrescription.parse(JSON.parse(readFileSync(join(pasta, arquivo), "utf8")));
    catalogo.set(`${dados.prescriber.crm.uf.toUpperCase()}-${dados.prescriber.crm.number}`, dados);
  }
  return catalogo;
}
