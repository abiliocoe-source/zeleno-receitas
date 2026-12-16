import { ErpAlpha } from "./erp-alpha.ts";
import { ErpBeta } from "./erp-beta.ts";
import type { ErpAdapter } from "./types.ts";

// ERP novo = o arquivo do adaptador + uma linha nesta lista.
const adaptadores: ErpAdapter[] = [
  new ErpAlpha(),
  new ErpBeta(),
];

const porNome = new Map(adaptadores.map((a) => [a.name, a]));

export function getErpAdapter(name: string): ErpAdapter | undefined {
  return porNome.get(name);
}
