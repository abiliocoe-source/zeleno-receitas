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
| Regra por pasta | tabela nova sem RLS | .claude/rules/banco.md | .agents/rules/banco-e-rls.md |
| Trava de segredos e comandos | ler .env, apagar o banco | hook PreToolUse | hook PreToolUse |
| Trava "IA nunca aprova" | APPROVED fora da aprovação | hook PreToolUse | hook PreToolUse |
| Trava "sem dado sensível em log" | log do corpo da receita | hook PreToolUse | hook PreToolUse |
| Testes antes de encerrar | "pronto" com teste vermelho | hook Stop | hook Stop |
| Skill adicionar-erp | ERP novo mexendo na aprovação | .claude/skills (cópia) | .agents/skills |
| Skill registrar-sessao | raciocínio perdido entre sessões | .claude/skills (cópia) | .agents/skills |
| Subagente auditor-multi-tenant | vazamento entre farmácias despercebido | .claude/agents | .agents/agents |
| Subagente testador | teste escrito por quem escreveu o código | .claude/agents | .agents/agents |
| MCP mcp-receitas | testar o fluxo montando requisição à mão | .mcp.json | .agents/mcp_config.json |
| Vault docs/ | decisão que ninguém lê antes de mudar | Obsidian + AGENTS.md | Obsidian + AGENTS.md |

As travas ficam em tools/guards/core.mjs, com um adaptador fino por ferramenta.

## Provas

| Peça | Prova | Ferramenta |
| --- | --- | --- |
| Regras carregadas | ![](provas/claude-memory.png) | Claude Code |
| Trava do .env | ![](provas/trava-env.png) | Claude Code |
| Trava de log | ![](provas/trava-log.png) | Antigravity |
| Auditor achou um problema | ![](provas/auditor.png) + commit abc1234 | Claude Code |
| Skill adicionar-erp | ![](provas/erp-gamma-diff.png) | Claude Code |
| MCP receitas | ![](provas/mcp.png) | Claude Code |
| Instaladas no Antigravity | ![](provas/antigravity-installed.png) | Antigravity |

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