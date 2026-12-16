import { defineConfig } from "vitest/config";

// Os arquivos de teste compartilham o banco zeleno_test (migrate e seed no beforeAll):
// um arquivo por vez evita duas migrations rodando ao mesmo tempo.
export default defineConfig({
  // WORKER_ENABLED=false: nos testes a entrega só acontece quando o teste chama dispatchOnce().
  // globalSetup: zera o zeleno_test (migrate, TRUNCATE, seed) uma vez por rodada.
  test: { fileParallelism: false, env: { WORKER_ENABLED: "false" }, globalSetup: ["test/global-setup.ts"] },
});
