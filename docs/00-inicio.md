---
tipo: indice
---
# Zeleno Receitas: mapa da documentação

Porta de entrada da vault (a pasta `docs/`). Os links são relativos: funcionam no
Obsidian e no GitHub.

## Comece por aqui

- [README do projeto](../README.md): rodar em 2 comandos, decisões e produção
- [Regras dos agentes (AGENTS.md)](../AGENTS.md), importado pelo [CLAUDE.md](../CLAUDE.md)
- [Ambiente de agentes: mapa, provas e diário de decisões](agentes.md)
- [Provas explicadas (prints 1 a 31)](provas/PROVAS-EXPLICADAS.md)
- [Erros e depurações (15 casos)](depuracoes.md)

## Decisões

- [001 Isolamento com RLS](decisoes/001-RLS.md)
- [002 ERP desacoplado com outbox e adaptadores](decisoes/002-ERP%20desacoplado%20com%20outbox%20e%20adaptadores.md)
- [003 IA atrás de uma interface](decisoes/003-IA-atras-de-interface.md)
- [004 Token simulado](decisoes/004-token-simulado.md)
- [005 Logs por lista de permissão](decisoes/005-logs-lista-de-permissao.md)

## Diário de bordo

Uma nota por dia em [sessoes/](sessoes/). Os melhores momentos viram o diário de decisões em
[agentes.md](agentes.md#diário-de-decisões).

| Dia | O que aconteceu |
| --- | --- |
| [15/12](sessoes/2026-12-15.md) | repositório, vault e agentes; banco com RLS; travas; base da API; receitas por texto e PDF |
| [16/12](sessoes/2026-12-16.md) | aprovação, outbox e ERP; testes das regras; MCP receitas; auditor barra `aprovar_como`; erp-gamma |
| [17/12](sessoes/2026-12-17.md) | Antigravity pelo CLI `agy`; decisões 001 a 005 escritas; README curto e vault revisada |

## Modelos (Templates)

- [Diário do dia](templates/diario.md)
- [Decisão](templates/decisao.md)

## Onde fica cada peça no repositório

| Peça | Caminho |
| --- | --- |
| Código da API | `src/` (auth, db, prescriptions, erp, outbox, logging) |
| Testes | `test/`; as regras indispensáveis em `test/regras/` |
| Banco | `db/init/`, `db/migrations/`, `db/seed.sql` |
| Travas (hooks) | `tools/guards/` + `.claude/settings.json` e `.agents/hooks.json` |
| MCP próprio | `tools/mcp-receitas/server.mjs` + `.mcp.json` |
| Skills | `.agents/skills/` (original) e `.claude/skills/` (cópia) |
| Subagentes | `.claude/agents/` e `.agents/agents/` |
| Regra por pasta | `.claude/rules/banco.md` e `.agents/rules/banco-e-rls.md` |
| CI | `.github/workflows/ci.yml` |
