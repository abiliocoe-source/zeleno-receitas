<!-- RASCUNHO: só fatos conferidos no repositório. Os porquês ficam com o Abilio: troque cada [sua frase] e [Por que eu: ...]. -->

# zeleno-receitas

![ci](https://github.com/abiliocoe-source/zeleno-receitas/actions/workflows/ci.yml/badge.svg)

API multi-tenant para farmácias de manipulação: recebe uma receita em PDF ou texto, a extração deixa a receita em `PENDING_REVIEW`, um farmacêutico aprova e o worker da outbox entrega a receita ao ERP configurado da farmácia.

[sua frase]

## Rodar e testar (2 comandos)

Precisa só de Docker com Compose.

```sh
docker compose up -d --build --wait
docker compose exec api npm test
```

O primeiro sobe o Postgres 16 e a API (porta 3000, só em 127.0.0.1) e espera os dois healthchecks. Ao subir, a API roda `migrate` e `seed` e depois o servidor. Os testes usam o banco `zeleno_test`, nunca o `zeleno` de desenvolvimento.

## Fluxo completo (demo)

Com tudo no ar:

```sh
docker compose exec api npm run demo
```

Para a Farmácia A (`tenant-a`) e a Farmácia B (`tenant-b`), a demo:

1. envia a receita de exemplo como atendente (201, `PENDING_REVIEW`);
2. confere que antes da aprovação não há entrega ao ERP;
3. tenta aprovar como atendente (403);
4. aprova como farmacêutico (200);
5. espera o worker entregar ao ERP da farmácia (status `SENT`).

No fim, a Farmácia B tenta ler a receita da Farmácia A e recebe 404. A demo só roda com `NODE_ENV=development` e contra uma API em localhost, e imprime apenas IDs, status, nome do ERP e tentativas.

Token de teste para chamar a API à mão:

```sh
docker compose exec api npm run -s token -- u-farm-a
```

## Estrutura

```
src/
  auth/            verificação do token (JWT HS256)
  db/              pool e withTenant
  prescriptions/   rotas, extrator (interface + MockExtractor), aprovação e status
  erp/             interface ErpAdapter, erp-alpha, erp-beta e registry
  outbox/          worker que entrega ao ERP
  logging/         configuração dos logs
db/
  init/            papel zeleno_app (sem superuser e sem BYPASSRLS) e permissões
  migrations/      SQL versionado
  seed.sql         farmácias e usuários fictícios
scripts/           migrate, seed, token, demo, agents-sync
test/              testes Vitest; test/regras/ tem isolamento, papel, fluxo-erp, ia-nao-aprova e logs-sem-pii
tools/
  guards/          travas dos agentes (Claude Code e Antigravity)
  mcp-receitas/    servidor MCP de desenvolvimento
docs/              decisões, agentes, provas e diário (vault do Obsidian)
.claude/  .agents/ skills, subagentes e hooks do Claude Code e do Antigravity
AGENTS.md          regras para agentes (CLAUDE.md importa este arquivo)
```

## Decisões

[sua frase]

[Por que eu: ...]

Decisões registradas em [docs/decisoes/](docs/decisoes/).

## Riscos conhecidos (produção)

- **Extração de PDF sem timeout.** O upload tem limites de 5 MB, 20 páginas e 20000 caracteres de texto (`src/prescriptions/routes.ts`), mas a leitura do PDF (unpdf) roda no processo da API sem limite de tempo. O extrator real precisa rodar em `worker_thread` com `resourceLimits`. [Por que eu: ...]
- **Imagem de desenvolvimento.** O `Dockerfile` copia `test/` para a imagem e o `src/server.ts` usa o `MockExtractor` com as receitas de `test/fixtures`. [Por que eu: ...]
- **Credencial de admin no processo da API.** O contêiner da API recebe `DATABASE_ADMIN_URL` porque roda `migrate` e `seed` antes do servidor (o servidor em si conecta como `zeleno_app`). Em produção o migrate deve ser um passo separado. [Por que eu: ...]
- **Testes compartilham o banco `zeleno_test`.** Os arquivos rodam um por vez (`fileParallelism: false`) e o `globalSetup` zera o banco a cada rodada, então duas sessões não podem rodar `npm test` ao mesmo tempo. [Por que eu: ...]
