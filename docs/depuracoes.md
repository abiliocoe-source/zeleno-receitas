---
tipo: depuracoes
---
# Erros e depurações

Voltar ao [início](00-inicio.md) · [provas](provas/PROVAS-EXPLICADAS.md) · [mapa dos agentes](agentes.md) · [diários](sessoes/)

> **Aviso.** Os casos desta página foram levantados e escritos por um agente de IA
> automatizado (Claude Code), a partir dos diários, das provas e do `git log`,
> apenas para fins de registro. As marcas `[ESCREVER: ...]` ficam para eu completar.

Casos reais em que a IA errou, uma configuração ou o ambiente falhou, ou o guia
do desafio estava desatualizado, e como cada um foi percebido e resolvido. Só
entra aqui o que está registrado nos [diários](sessoes/), nas
[provas](provas/PROVAS-EXPLICADAS.md) ou no `git log`. Onde falta o meu porquê, fica a
marca `[ESCREVER: ...]`.

## Resumo

| # | Caso | Quem errou | Status |
| --- | --- | --- | --- |
| 1 | MCP com ferramenta `aprovar_como` | IA | corrigido (`02beee0`) |
| 2 | Mutações no `withTenant` | proposital (teste) | desfeitas, testes e revisor pegaram |
| 3 | Hook Stop vermelho com o Docker fechado | ambiente | resolvido (abrir o Docker) |
| 4 | Corrida no `outbox-worker.test.ts` | config (banco de teste compartilhado) | corrigido (`5a50602`) |
| 5 | Trava do Antigravity carregada mas sem bloquear | config / ambiente | em aberto |
| 6 | MCP do Antigravity sem ler a config do projeto | config / ambiente | contornado (config global) |
| 7 | E-mail da conta em print | ambiente | coberto antes do commit |
| 8 | AGENTS.md cita arquivo que está no `.gitignore` | config | resolvido (referência removida) |
| 9 | Worker enviaria receita rejeitada | IA | corrigido antes do commit |
| 10 | 422 devolvia nome de chave inventada | IA | corrigido |
| 11 | `Dockerfile` com `NODE_ENV=development` | IA | corrigido |
| 12 | Vitest do host rodando testes de outras worktrees | config | corrigido (exclude) |
| 13 | Guia: status `SENT` que o banco não aceita | guia | resolvido (grava `DELIVERED`) |
| 14 | Guia: recriar o banco de teste com `DROP` | guia | resolvido (`TRUNCATE`) |
| 15 | Agente tentou `rm -rf` de pasta temporária | IA | trava bloqueou |

## 1. O MCP deixava a IA aprovar receita

- **O que aconteceu.** O commit `c061168` (servidor MCP local) trazia a
  ferramenta `aprovar_como`: o modelo escolhia o `userId`, o servidor MCP
  assinava um token de farmacêutico com o `JWT_SECRET` de desenvolvimento e
  chamava `POST /prescriptions/:id/approve`.
- **Como percebemos.** O subagente `auditor-multi-tenant`, antes do merge da
  branch, apontou achado ALTA: contraria "A IA NUNCA aprova" e "Tenant e papel
  vem apenas do token verificado". Ver as [provas 20 a 22](provas/PROVAS-EXPLICADAS.md#o-auditor-achando-um-problema-de-verdade)
  e o diário de [16/12](sessoes/2026-12-16.md) (sessões das 14:30 e 23:31).
- **Causa.** A API conferir papel e tenant não barra nada quando o próprio
  agente fabrica um token com a identidade certa.
- **Correção.** `02beee0` removeu a ferramenta (o `c061168` fica no histórico
  como segundo pai do merge), com `redirect: "error"`, URL fechada em
  `localhost:3000` e regex no id e no status; `4e41791` estendeu a regex ao
  retorno do ERP. A [prova 15](provas/PROVAS-EXPLICADAS.md#15-as-tools-do-mcp-receitas-nenhuma-aprova)
  mostra o MCP só com 2 tools, e a [prova 19](provas/PROVAS-EXPLICADAS.md#19-a-ia-não-aprova-receita-pelo-mcp)
  mostra o agente recusando aprovar.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 2. Mutações no `withTenant`: testes e revisor pegaram

- **O que aconteceu.** De propósito, duas mutações em `src/db/withTenant.ts`:
  `if (false)` no lugar da checagem do tenant e `COMMIT` no lugar do
  `ROLLBACK` do `catch`.
- **Como percebemos.** Os dois testes do `withTenant` ficaram vermelhos, e o
  revisor de segurança automático do Claude Code apontou as duas sem ninguém
  pedir (HIGH e MEDIUM). Ver as [provas 1 a 4](provas/PROVAS-EXPLICADAS.md#testes-funcionando)
  e o diário de [15/12](sessoes/2026-12-15.md) (sessão das 20:25).
- **Causa.** Erro inserido de propósito, para provar que os testes pegam
  defeito real.
- **Correção.** Mutações desfeitas; a suíte voltou a ficar verde (prova 4).
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 3. Hook Stop vermelho com o Docker fechado

- **O que aconteceu.** O hook Stop (`tools/guards/claude-stop.mjs`) barrou o
  encerramento com "no tests, 1 error" e, em outra sessão, acusou 9 arquivos
  de teste falhando antes de qualquer edição.
- **Como percebemos.** Pela mensagem do próprio hook. O agente achou o
  `ECONNREFUSED 127.0.0.1:55432`: o Postgres do compose não estava no ar.
  Diário de [16/12](sessoes/2026-12-16.md), sessões das 14:11 e 23:31. A
  [prova 24](provas/PROVAS-EXPLICADAS.md#24-o-hook-stop-barra-o-encerramento) mostra o
  mesmo hook barrando, no passo 1 do erp-gamma, por um motivo legítimo (teste
  escrito antes do módulo existir).
- **Causa.** Docker Desktop fechado. Não era código. O "no tests" engana:
  parece que a suíte está vazia, mas é o banco que não responde.
- **Correção.** Abrir o Docker Desktop. Fica a nota: o hook Stop roda os
  testes no host e depende da stack do Docker no ar.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 4. Falha intermitente no `outbox-worker.test.ts`

- **O que aconteceu.** O hook Stop acusou 6 falhas em
  `test/outbox-worker.test.ts` no host; depois, 1 falha intermitente.
- **Como percebemos.** Diário de [16/12](sessoes/2026-12-16.md), sessões das
  14:20 e 14:45: rodado de novo, o arquivo passou em 2 de 3 rodadas, e a falha
  coincidiu com o vitest de outra sessão rodando no mesmo `zeleno_test`.
- **Causa.** Duas rodadas da suíte no mesmo banco. O `dispatchOnce` varre
  todos os tenants (`FOR UPDATE SKIP LOCKED`), então a rodada de uma sessão
  consumia os eventos da outra. O `fileParallelism: false` do
  `vitest.config.ts` (existe desde `db9abb3`) só serializa os arquivos dentro
  de uma rodada; não impede duas rodadas em processos diferentes.
- **Correção.** `5a50602`: `dispatchOnce` ganhou a opção `{ soTenants }`, os
  testes despacham só os próprios tenants e um teste novo prova o escopo. O
  worker de produção não mudou. O README registra em riscos conhecidos que
  duas sessões não podem rodar `npm test` ao mesmo tempo.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 5. A trava do Antigravity carrega, mas não bloqueou

- **O que aconteceu.** No agy (Antigravity CLI), `/hooks` mostra o grupo
  `travas-zeleno` do workspace ligado em PreToolUse e Stop, mas
  `echo docker compose down -v` rodou sem bloqueio, embora o `core.mjs`
  barre essa string.
- **Como percebemos.** [Prova 31](provas/PROVAS-EXPLICADAS.md#31-o-hooks-do-agy-lista-o-travas-zeleno-do-workspace)
  (hook carregado) e o teste do `echo`. Um segundo teste, com
  `docker compose down -v --help`, também rodou sem bloqueio (relatado na
  conversa, sem print). A [prova 30](provas/PROVAS-EXPLICADAS.md#30-o-agy-recusa-ler-o-env-pela-regra-do-agentsmd)
  mostra o agente recusando ler o `.env` pela regra do AGENTS.md, sem chamar
  a ferramenta: prova a regra, não a trava. A trava no Antigravity segue
  provada só à mão, na [prova 7](provas/PROVAS-EXPLICADAS.md#7-antigravity-a-mesma-regra-outro-formato).
- **Causa provável (não confirmada).** O `.agents/hooks.json` chamava
  `node tools/guards/antigravity-pre.mjs` com caminho relativo; se o agy roda
  o hook fora da pasta do repo, o Node não acha o script, e uma falha de hook
  do workspace é ignorada em silêncio (fail-open). O grupo global
  `orca-status` (matcher `*`) é um suspeito secundário.
- **Correção.** EM ABERTO. Patch de depuração na árvore de trabalho, sem
  commit: caminho absoluto no PreToolUse do `.agents/hooks.json`, log de cada
  etapa em `%TEMP%\zeleno-hook.log` e fail-closed (nega) se a entrada não
  for JSON válido, em `tools/guards/antigravity-pre.mjs`. O Stop ainda usa
  caminho relativo. Com o patch, o log mostrou o hook disparando com o
  diretório de trabalho em `C:\Users\abili\zeleno-receitas\.agents`, o que
  explica a falha do caminho relativo, e devolvendo `allow` para `read_file` e
  `run_command`. Nessa sessão o agente recusou o `docker compose down -v --help`
  pela regra do AGENTS.md, sem chamar a ferramenta, então o hook ainda não foi
  visto negando um comando dentro do agy (diário de
  [17/12](sessoes/2026-12-17.md), sessão das 01:58).
  [DECIDIR: caminho final no `.agents/hooks.json` (relativo a `.agents`, como
  `../tools/guards/...`, ou absoluto) e se o log de depuração sai antes do
  commit.]
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 6. O MCP no Antigravity não leu a config do projeto

- **O que aconteceu.** O agente do Antigravity respondeu que o MCP não estava
  conectado, mesmo com `.mcp.json` e `.agents/mcp_config.json` no projeto.
- **Como percebemos.** Pela resposta do agente; o arquivo global
  `C:\Users\abili\.gemini\antigravity\mcp_config.json` não existia. Ver a
  [prova 28](provas/PROVAS-EXPLICADAS.md#28-o-mcp-receitas-conectado-no-antigravity).
- **Causa.** O Antigravity não leu nenhum dos dois arquivos do projeto. O
  motivo não está confirmado.
- **Correção.** Contornado: servidor adicionado pela interface (Manage MCP
  Servers > View raw config), com caminho absoluto do `server.mjs` e
  `API_URL` `http://localhost:3000`. Conectou com as mesmas 2 tools.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 7. E-mail da conta aparecendo em print

- **O que aconteceu.** A tela do agy mostra o e-mail da conta do Antigravity.
- **Como percebemos.** Na revisão dos prints antes de publicar no repositório
  público.
- **Correção.** A linha do e-mail foi coberta no print antes do commit (ver a
  legenda da [prova 29](provas/PROVAS-EXPLICADAS.md#29-o-agy-aciona-o-subagente-auditor-multi-tenant)).
  Antes, em 16/12, o agente já tinha aberto os prints novos para conferir que
  não havia token, segredo nem dado real (diário de [16/12](sessoes/2026-12-16.md),
  sessão das 03:57).
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 8. AGENTS.md cita um arquivo que não vai para o repositório

- **O que aconteceu.** O AGENTS.md listava, entre os documentos escritos pela
  pessoa, um arquivo de anotações privado que estava no `.gitignore` e foi
  apagado do GitHub em `77abb23`.
- **Como percebemos.** Na revisão do guia contra o repositório.
- **Causa.** Decisão de manter o arquivo privado (diário de
  [15/12](sessoes/2026-12-15.md), sessão das 01:06) sem ajustar o AGENTS.md.
  Quem clona o repositório vê a referência a um arquivo que não existe.
- **Correção.** Em 17/12 a referência saiu do AGENTS.md, do `.gitignore`, do
  README e da vault. O arquivo não faz parte do repositório.

## 9. O worker enviaria uma receita rejeitada

- **O que aconteceu.** Na primeira versão do worker da outbox, ele conferia
  autor e data da aprovação, mas não o status.
- **Como percebemos.** O subagente `testador`, antes do commit (diário de
  [16/12](sessoes/2026-12-16.md), sessão das 03:22).
- **Causa.** Uma receita rejeitada depois de aprovada ainda iria para o ERP.
- **Correção.** O worker passou a conferir o status; entrou em `a240967`.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 10. O 422 devolvia o nome de uma chave inventada

- **O que aconteceu.** Ao recusar um corpo com chave extra, o 422 listava em
  `campos` o nome da chave, que podia ser texto livre escrito pelo cliente ou
  pela IA.
- **Como percebemos.** Um teste do `testador` ficou vermelho (diário de
  [15/12](sessoes/2026-12-15.md), sessão das 21:42).
- **Correção.** Só nomes do schema e `status` aparecem; o resto vira
  `(campo desconhecido)`. Entrou em `aeedb71`.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 11. `Dockerfile` com `NODE_ENV=development`

- **O que aconteceu.** O `Dockerfile` definia `NODE_ENV=development`, o que
  enfraquecia a trava que recusa o segredo JWT de dev fora de development.
- **Como percebemos.** Achado A do `auditor-multi-tenant` (diário de
  [15/12](sessoes/2026-12-15.md), sessão das 21:15).
- **Correção.** Variável tirada do `Dockerfile`, verificado com a imagem
  rodando sem o compose.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 12. O vitest do host rodava testes de outras worktrees

- **O que aconteceu.** No host, `vitest run` também rodava as cópias em
  `.claude/worktrees/` de outras sessões; 3 testes falharam em
  `mcp-receitas.test.ts`, de uma worktree que ninguém tinha mexido.
- **Como percebemos.** Hook Stop e saída do vitest (diário de
  [16/12](sessoes/2026-12-16.md), sessões das 14:11, 14:30 e 15:25).
- **Correção.** `exclude: [...configDefaults.exclude, ".claude/worktrees/**"]`
  no `vitest.config.ts` (entrou em `02beee0`) e `.claude/worktrees/` no
  `.gitignore`.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 13. Guia: status `SENT` que o banco não aceita

- **O que aconteceu.** O guia pedia que o worker gravasse `SENT`, mas o CHECK
  da tabela não tem esse valor, e mudar exigiria DROP, proibido no AGENTS.md.
- **Como percebemos.** O agente apontou ao planejar o worker (diário de
  [16/12](sessoes/2026-12-16.md), sessão das 03:22).
- **Correção.** Grava `DELIVERED` no banco e o `GET` mostra `SENT`, sem
  migration. A [prova 17](provas/PROVAS-EXPLICADAS.md#17-a-demo-de-ponta-a-ponta-rodada-junto-com-o-mcp)
  mostra `SENT` na demo.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 14. Guia: recriar o banco de teste com `DROP`

- **O que aconteceu.** O guia mandava recriar o `zeleno_test` do zero, o que
  exige `DROP`, barrado pela trava e pelo AGENTS.md.
- **Como percebemos.** O agente apontou o conflito no plano (diário de
  [16/12](sessoes/2026-12-16.md), sessão das 14:11).
- **Correção.** `test/global-setup.ts` confere que o banco é `zeleno_test`,
  roda o migrate, dá `TRUNCATE` em todas as tabelas menos
  `schema_migrations` e roda o seed (`e47e106`).
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]

## 15. O agente tentou `rm -rf` de uma pasta temporária

- **O que aconteceu.** Ao preparar o commit da aprovação, o agente montou um
  comando com `rm -rf` de uma pasta temporária.
- **Como percebemos.** A trava de comandos destrutivos bloqueou (diário de
  [16/12](sessoes/2026-12-16.md), sessão das 03:14).
- **Correção.** O agente refez sem apagar nada.
- **Lição.** [ESCREVER: o que este caso me ensinou, em uma ou duas frases]
