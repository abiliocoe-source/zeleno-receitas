import { configDefaults, defineConfig } from "vitest/config";

// Os arquivos de teste compartilham o banco zeleno_test (migrate e seed no beforeAll):
// um arquivo por vez evita duas migrations rodando ao mesmo tempo.
export default defineConfig({
  test: {
    fileParallelism: false,
    // WORKER_ENABLED=false: nos testes a entrega só acontece quando o teste chama dispatchOnce().
    env: { WORKER_ENABLED: "false" },
    // globalSetup: zera o zeleno_test (migrate, TRUNCATE, seed) uma vez por rodada.
    globalSetup: ["test/global-setup.ts"],
    // Worktrees de outras sessões ficam dentro do repositório: os testes delas não entram nesta rodada.
    exclude: [...configDefaults.exclude, ".claude/worktrees/**"],
  },
});
