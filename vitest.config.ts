import { defineConfig } from "vitest/config";

// Os arquivos de teste compartilham o banco zeleno_test (migrate e seed no beforeAll):
// um arquivo por vez evita duas migrations rodando ao mesmo tempo.
export default defineConfig({
  // WORKER_ENABLED=false: nos testes a entrega só acontece quando o teste chama dispatchOnce().
  test: { fileParallelism: false, env: { WORKER_ENABLED: "false" } },
});
