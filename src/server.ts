import { join } from "node:path";
import { buildApp } from "./app.ts";
import { MockExtractor } from "./prescriptions/extractor.ts";
import { carregarCatalogo } from "./prescriptions/mock-catalog.ts";

// Desenvolvimento: o mock reconhece as receitas de exemplo de test/fixtures pelo CRM.
// Uma extração real (IA) entra aqui no lugar do MockExtractor, sem mudar src/prescriptions/.
const extractor = new MockExtractor(carregarCatalogo(join(import.meta.dirname, "..", "test", "fixtures")));

const app = buildApp({ extractor });
await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
