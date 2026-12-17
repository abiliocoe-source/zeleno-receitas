---
tipo: entrega
---
# Ambiente de agentes

## Como trabalhei

O AGENTS.md é a fonte única de regras. O Claude Code lê pelo CLAUDE.md, que o
importa; o Antigravity lê direto. O que não pode depender da memória do modelo
virou trava (hook). Cada passo seguiu o mesmo ciclo: plano, minha correção,
implementação com travas, testes pelo testador, revisão pelo auditor e registro
no diário de bordo (docs/sessoes/). [Sua frase: o que você aprendeu sobre
trabalhar assim.]

## Mapa

| Peça | Que erro ela evita | Claude Code | Antigravity |
| --- | --- | --- | --- |
| Regras (AGENTS.md) | agente sem contexto do domínio | CLAUDE.md com @AGENTS.md | AGENTS.md |
| Trava de segredos e comandos | ler .env, apagar o banco | hook PreToolUse | hook PreToolUse |
| Trava "IA nunca aprova" | APPROVED fora da aprovação | hook PreToolUse | hook PreToolUse |
| Trava "sem dado sensível em log" | log do corpo da receita | hook PreToolUse | hook PreToolUse |
| Testes antes de encerrar | "pronto" com teste vermelho | hook Stop | hook Stop |
| Skill adicionar-erp | ERP novo mexendo na aprovação | .claude/skills (cópia) | .agents/skills |
| Skill registrar-sessao | raciocínio perdido entre sessões | .claude/skills (cópia) | .agents/skills |
| Subagente auditor-multi-tenant | vazamento entre farmácias despercebido | .claude/agents | — |
| Subagente testador | teste escrito por quem escreveu o código | .claude/agents | — |
| MCP mcp-receitas | testar o fluxo montando requisição à mão | .mcp.json | .agents/mcp_config.json |
| Vault docs/ | decisão que ninguém lê antes de mudar | Obsidian + AGENTS.md | Obsidian + AGENTS.md |

As travas ficam em tools/guards/core.mjs, com um adaptador fino por ferramenta.

## Provas

| Peça | Prova | Ferramenta |
| --- | --- | --- |
| Testes pegam defeito real no withTenant | [provas 1 e 4](provas/README.md#provas-os-testes-pegam-defeito-real) | Claude Code |
| Revisor de segurança automático | [provas 2 e 3](provas/README.md#2-alerta-do-revisor-de-segurança-automático) | Claude Code |
| Trava do .env | [prova 5](provas/README.md#5-claude-code-ler-env-é-bloqueado) | Claude Code |
| Trava de comando destrutivo | [prova 6](provas/README.md#6-claude-code-docker-compose-down--v-é-bloqueado) | Claude Code |
| Mesma trava, formato do Antigravity | [prova 7](provas/README.md#7-antigravity-a-mesma-regra-outro-formato) | Antigravity (script à mão) |
| Subagente auditor-multi-tenant barra aprovar_como (c061168, corrigido em 02beee0) | [provas 20 a 22](provas/README.md#o-auditor-achando-um-problema-de-verdade) | Claude Code |
| Claude Code carrega o AGENTS.md pelo CLAUDE.md (@-imported) | [prova 23](provas/README.md#o-claude-code-carrega-o-agentsmd) | Claude Code |
| Hook Stop barra encerrar com o teste do erp-gamma vermelho (passo 1, antes da implementação) | [prova 24](provas/README.md#24-o-hook-stop-barra-o-encerramento) | Claude Code |
| Teste novo do erp-gamma falha por módulo ausente | [prova 25](provas/README.md#25-o-teste-novo-falha-por-módulo-ausente) | Claude Code |
| Suíte inteira verde com o erp-gamma implementado (passo 2): 22 arquivos, 291 testes passando e 1 ignorado | [prova 26](provas/README.md#26-a-suíte-inteira-fica-verde-com-o-erp-gamma) | Claude Code |
| Diff do erp-gamma contra o main: em código só src/erp/erp-gamma.ts, src/erp/registry.ts e test/erp-gamma.test.ts, nada em src/prescriptions/ | [prova 27](provas/README.md#27-git-diff---stat-main) | Claude Code |

[Uma linha por prova que você realmente tirou. Onde algo não funcionou, diga
o que tentou: por exemplo, se a trava no Antigravity só disparou pelo CLI agy.]

## Diário de decisões

Momentos em que a IA errou e o ambiente pegou, ou em que eu corrigi.
O registro completo de cada sessão está em [sessoes/](sessoes/).

### 1. [título curto do momento]
- Data e sessão: [link para a nota do dia, ex.: sessoes/2026-12-15.md]
- O que a IA propôs: 
- O que eu fiz: 
- Por quê: 
- Quem pegou: trava / auditor / testador / eu na revisão

### 2. ...
### 3. ...