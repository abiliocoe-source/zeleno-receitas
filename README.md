# zeleno-receitas

![ci](https://github.com/abiliocoe-source/zeleno-receitas/actions/workflows/ci.yml/badge.svg)

API multi-tenant para farmácias de manipulação: recebe uma receita em PDF ou texto, a IA extrai os dados, a receita fica em `PENDING_REVIEW` até um farmacêutico aprovar, e só então um worker entrega o pedido ao ERP da farmácia.

## Como rodar (2 comandos)

Precisa só de Docker com Compose.

```sh
docker compose up -d --build --wait
docker compose exec api npm test
```

O primeiro sobe o Postgres 16 e a API (porta 3000, só em 127.0.0.1), roda as migrations e o seed e espera os healthchecks. O segundo roda a suíte inteira no banco `zeleno_test`; os três testes pedidos no desafio (isolamento, papel e ERP certo) estão em [`test/regras/`](test/regras/).

Opcional, com tudo no ar: `docker compose exec api npm run demo` faz o fluxo completo para as duas farmácias, da receita enviada até a entrega no ERP.

## Decisões arquiteturais

1. **Isolamento no banco, com RLS** ([001](docs/decisoes/001-RLS.md)). Todas as tabelas de farmácia têm `ENABLE` e `FORCE ROW LEVEL SECURITY`, e toda requisição roda dentro de `withTenant()`, com a API conectada como `zeleno_app` (sem superusuário nem `BYPASSRLS`). Escolhi RLS em vez de um schema por farmácia porque, com 200 farmácias, seriam 200 schemas para migrar e manter. (para mais informações: [001-RLS.md](docs/decisoes/001-RLS.md))
2. **ERP desacoplado com outbox e adaptadores** ([002](docs/decisoes/002-ERP%20desacoplado%20com%20outbox%20e%20adaptadores.md)). A aprovação grava status, auditoria e um evento na `erp_outbox` na mesma transação e não chama o ERP. O worker entrega com `SKIP LOCKED`, tenta 5 vezes e marca `FAILED`. ERP novo é um adaptador em `src/erp/` e uma linha no registry. (para mais informações: [002-ERP desacoplado com outbox e adaptadores.md](docs/decisoes/002-ERP%20desacoplado%20com%20outbox%20e%20adaptadores.md))
3. **IA atrás de uma interface** ([003](docs/decisoes/003-IA-atras-de-interface.md)). O `PrescriptionExtractor` devolve `unknown` e um schema Zod sem campo de status decide o que vale. A regra "a IA nunca aprova" tem quatro camadas: schema, status inicial do banco, papel `pharmacist` em `approvePrescription()` e o `CHECK aprovada_tem_autor`. (para mais informações: [003-IA-atras-de-interface.md](docs/decisoes/003-IA-atras-de-interface.md))
4. **Token simulado com JWT** ([004](docs/decisoes/004-token-simulado.md)). JWT HS256 verificado com `jose`; tenant e papel vêm só do token, nunca do corpo, da URL ou de um header solto. `npm run token` gera um token para qualquer usuário do seed. (para mais informações: [004-token-simulado.md](docs/decisoes/004-token-simulado.md))
5. **Logs por lista de permissão** ([005](docs/decisoes/005-logs-lista-de-permissao.md)). Os logs levam só IDs, método, rota, status e tempo; o `redact` é a rede de segurança e o erro do Postgres entra só com `code` e `constraint`. (para mais informações: [005-logs-lista-de-permissao.md](docs/decisoes/005-logs-lista-de-permissao.md))

## O que eu faria diferente em produção

Hoje a leitura  do PDF roda no mesmo processo da API, limitando tamanho paginas e carateres, mas sem time limit. Em produção eu moveria isso para um worker_thread com resourceLimits e timeout, evitando que um PDF pesado trave a API inteira

Tornaria possível também a opção do farmacêutico editar os campos que a IA extrai antes de aprovar, gravando na auditoria a saída original e a editada pelo farmacêutico 

Separaria a etapa da API receber DATABASE_ADMIN_URL para rodar migrate e seed em uma etapa de deploy, deixando a API conectada apenas com o usuário restrito (zeleno_app).

Trocaria o segredo de desenvolvimento por um provedor de identidade, além de validar se o usuário continua ativo (hoje um token vale por 1 h sem consultar o banco).

Removeria test/ e o MockExtractor do build final, instalando apenas dependências de runtime com npm ci --omit=dev.


## Obsidian como memória do projeto

Utilizei o Obsidian como memória do projeto para organizar e estruturar o repositório.

![Grafo do Obsidian](docs/provas/grafo-obsidian.png)

## Índice do Repo

| Onde | O que tem |
| --- | --- |
| [docs/00-inicio.md](docs/00-inicio.md) | porta de entrada da vault do Obsidian |
| [docs/decisoes/](docs/decisoes/) | as decisões 001 a 005, cada uma com os testes que a provam |
| [docs/provas/PROVAS-EXPLICADAS.md](docs/provas/PROVAS-EXPLICADAS.md) | as 31 provas (prints), cada uma com o comando, o que mostra e por que importa |
| [docs/agentes.md](docs/agentes.md) | ambiente de agentes: mapa das peças no Claude Code e no Antigravity, provas e diário de decisões |
| [docs/depuracoes.md](docs/depuracoes.md) | 15 casos de erro e depuração, registrados por um agente de IA (Claude Code) |
| [docs/sessoes/](docs/sessoes/) | diário de bordo, uma nota por dia |
| [AGENTS.md](AGENTS.md) e [CLAUDE.md](CLAUDE.md) | regras para os agentes; o CLAUDE.md importa o AGENTS.md |
| [src/](src/) | API: `auth`, `db` (`withTenant`), `prescriptions`, `erp`, `outbox` e `logging` |
| [test/](test/) | testes Vitest; as regras indispensáveis em [test/regras/](test/regras/) |
| [db/](db/) | papéis, migrations e seed |
| [tools/guards/](tools/guards/) | travas (hooks) do Claude Code e do Antigravity |
| [tools/mcp-receitas/](tools/mcp-receitas/) | servidor MCP próprio, sem ferramenta de aprovação |
| [.claude/](.claude/) e [.agents/](.agents/) | skills, subagentes, regras e hooks de cada ferramenta |
| [.github/workflows/ci.yml](.github/workflows/ci.yml) | CI que roda os 2 comandos |
