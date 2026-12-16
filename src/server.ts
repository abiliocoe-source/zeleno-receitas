import { join } from "node:path";
import { buildApp } from "./app.ts";
import { iniciarWorker } from "./outbox/worker.ts";
import { MockExtractor } from "./prescriptions/extractor.ts";
import { carregarCatalogo } from "./prescriptions/mock-catalog.ts";

// Desenvolvimento: o mock reconhece as receitas de exemplo de test/fixtures pelo CRM.
// Uma extração real (IA) entra aqui no lugar do MockExtractor, sem mudar src/prescriptions/.
const extractor = new MockExtractor(carregarCatalogo(join(import.meta.dirname, "..", "test", "fixtures")));

const app = buildApp({ extractor });

// O worker da outbox vive no processo do servidor. WORKER_ENABLED=false desliga (os testes usam).
if (process.env.WORKER_ENABLED !== "false") {
  let parar: (() => Promise<void>) | undefined;
  app.addHook("onReady", async () => {
    parar = iniciarWorker(app.db, app.log);
  });
  // onClose roda em ordem inversa: este para o worker antes de o buildApp fechar o pool.
  app.addHook("onClose", async () => {
    await parar?.();
  });
}

await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3000) });
