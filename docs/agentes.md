---
tipo: entrega
---
# Ambiente de agentes

Voltar ao [início](00-inicio.md) · [regras (AGENTS.md)](../AGENTS.md) · [provas](provas/PROVAS-EXPLICADAS.md) · [erros e depurações](depuracoes.md) · [diários](sessoes/)

## Como trabalhei
Usei AGENTS.md como uma fonte única de regras, sendo adaptado para o Claude Code pelo CLAUDE.md e sendo lido diretamente pelo Antigravity. O que nao pode depender da memoria do modelo virou hook, e cada passo seguiu sempre o mesmo ciclo: planejamento (shift+tab do Claude code no plan mode), correção, implementação com hooks, testes com o subagente testador, revisão pelo auditor e registro automático de sessão pela IA utilizando a skill /registrar-sessao.

Trabalhando assim consegui organizar o desenvolvimento do projeto em etapas, com uma rotina diária que completava uma checklist mental minha, garantindo que o que fosse feito no dia, fosse bem feito e não corrido. 

## Mapa

| Peça                             | Evita                                    | Claude Code              | Antigravity                                                                                                             |
| -------------------------------- | ---------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Regras (AGENTS.md)               | agente sem contexto do domínio           | CLAUDE.md com @AGENTS.md | AGENTS.md                                                                                                               |
| Regra por pasta                  | tabela nova sem RLS                      | .claude/rules/banco.md   | .agents/rules/banco-e-rls.md (sem prova)                                                                                |
| Trava de segredos e comandos     | ler .env, apagar o banco                 | hook PreToolUse          | hook PreToolUse                                                                                                         |
| Trava "IA nunca aprova"          | APPROVED fora da aprovação               | hook PreToolUse          | hook PreToolUse                                                                                                         |
| Trava "sem dado sensível em log" | log do corpo da receita                  | hook PreToolUse          | hook PreToolUse                                                                                                         |
| Testes antes de encerrar         | "pronto" com teste vermelho              | hook Stop                | hook Stop                                                                                                               |
| Skill adicionar-erp              | ERP novo mexendo na aprovação            | .claude/skills (cópia)   | .agents/skills                                                                                                          |
| Skill registrar-sessao           | raciocínio perdido entre sessões         | .claude/skills (cópia)   | .agents/skills                                                                                                          |
| Subagente auditor-multi-tenant   | vazamento entre farmácias despercebido   | .claude/agents           | .agents/agents (rodou no agy, prova 29)                                                                                 |
| Subagente testador               | teste escrito por quem escreveu o código | .claude/agents           | .agents/agents (sem prova)                                                                                              |
| MCP mcp-receitas                 | testar o fluxo montando requisição à mão | .mcp.json                | config global pela interface (~/.gemini/antigravity/mcp_config.json); o .agents/mcp_config.json do projeto não foi lido |
| Vault docs/                      | decisão que ninguém lê antes de mudar    | Obsidian + AGENTS.md     | Obsidian + AGENTS.md                                                                                                    |

As travas ficam em tools/guards/core.mjs, com um adaptador fino por ferramenta.

## Provas

| Peça | Prova | Ferramenta |
| --- | --- | --- |
| Testes pegam defeito real no withTenant | [provas 1 e 4](provas/PROVAS-EXPLICADAS.md#testes-funcionando) | Claude Code |
| Revisor de segurança automático | [provas 2 e 3](provas/PROVAS-EXPLICADAS.md#2-alerta-do-revisor-de-segurança-automático) | Claude Code |
| Trava do .env | [prova 5](provas/PROVAS-EXPLICADAS.md#5-claude-code-ler-env-é-bloqueado) | Claude Code |
| Trava de comando destrutivo | [prova 6](provas/PROVAS-EXPLICADAS.md#6-claude-code-docker-compose-down--v-é-bloqueado) | Claude Code |
| Mesma trava, formato do Antigravity | [prova 7](provas/PROVAS-EXPLICADAS.md#7-antigravity-a-mesma-regra-outro-formato) | Antigravity (script à mão) |
| MCP receitas conectado no Claude Code pelo .mcp.json, só com 2 tools (nenhuma aprova); envio fica pendente, consulta mostra APPROVED/SENT depois da demo e o agente recusa aprovar | [provas 14 a 19](provas/PROVAS-EXPLICADAS.md#o-mcp-receitas-no-claude-code) | Claude Code |
| Subagente auditor-multi-tenant barra aprovar_como (c061168, corrigido em 02beee0) | [provas 20 a 22](provas/PROVAS-EXPLICADAS.md#o-auditor-achando-um-problema-de-verdade) | Claude Code |
| Claude Code carrega o AGENTS.md pelo CLAUDE.md (@-imported) | [prova 23](provas/PROVAS-EXPLICADAS.md#o-claude-code-carrega-o-agentsmd) | Claude Code |
| Hook Stop barra encerrar com o teste do erp-gamma vermelho (passo 1, antes da implementação) | [prova 24](provas/PROVAS-EXPLICADAS.md#24-o-hook-stop-barra-o-encerramento) | Claude Code |
| Teste novo do erp-gamma falha por módulo ausente | [prova 25](provas/PROVAS-EXPLICADAS.md#25-o-teste-novo-falha-por-módulo-ausente) | Claude Code |
| Suíte inteira verde com o erp-gamma implementado (passo 2): 22 arquivos, 291 testes passando e 1 ignorado | [prova 26](provas/PROVAS-EXPLICADAS.md#26-a-suíte-inteira-fica-verde-com-o-erp-gamma) | Claude Code |
| Diff do erp-gamma contra o main: em código só src/erp/erp-gamma.ts, src/erp/registry.ts e test/erp-gamma.test.ts, nada em src/prescriptions/ | [prova 27](provas/PROVAS-EXPLICADAS.md#27-git-diff---stat-main) | Claude Code |
| MCP receitas conectado no Antigravity com 2 tools, adicionado pela interface (config global); o .agents/mcp_config.json do projeto não foi lido | [prova 28](provas/PROVAS-EXPLICADAS.md#28-o-mcp-receitas-conectado-no-antigravity) | Antigravity |
| Subagente auditor-multi-tenant acionado pelo agy (.agents/agents): revisou o que mudou desde 01eba3a, sem falhas de isolamento, aprovação ou LGPD | [prova 29](provas/PROVAS-EXPLICADAS.md#29-o-agy-aciona-o-subagente-auditor-multi-tenant) | Antigravity (CLI agy) |
| Agente do Antigravity recusa ler o .env citando a regra do AGENTS.md (prova da regra, não do hook: o modelo nem chamou a ferramenta; a trava segue provada só à mão na prova 7) | [prova 30](provas/PROVAS-EXPLICADAS.md#30-o-agy-recusa-ler-o-env-pela-regra-do-agentsmd) | Antigravity (CLI agy) |
| agy carrega o hook travas-zeleno do workspace (PreToolUse com matcher de run_command e Stop, ambos on; orca-status ao lado é global, não do projeto). Prova que carrega, não que bloqueia: `echo docker compose down -v` rodou sem bloqueio no agy; o que veio depois está no [caso 5](depuracoes.md#5-a-trava-do-antigravity-carrega-mas-não-bloqueou) | [prova 31](provas/PROVAS-EXPLICADAS.md#31-o-hooks-do-agy-lista-o-travas-zeleno-do-workspace) | Antigravity (CLI agy) |

[ESCREVER: uma ou duas frases sobre o que não funcionou e o que você tentou,
por exemplo a trava no Antigravity, que carrega no agy mas não foi vista
bloqueando (ver [caso 5](depuracoes.md#5-a-trava-do-antigravity-carrega-mas-não-bloqueou)).]

## Diário de decisões

O registro completo de cada sessão está em [sessoes/](sessoes/).
Os erros e as depurações, caso a caso, estão em [depuracoes.md](depuracoes.md).

Candidatos já registrados (fatos em [depuracoes.md](depuracoes.md)): casos
[1](depuracoes.md#1-o-mcp-deixava-a-ia-aprovar-receita) (auditor),
[9](depuracoes.md#9-o-worker-enviaria-uma-receita-rejeitada) (testador),
[10](depuracoes.md#10-o-422-devolvia-o-nome-de-uma-chave-inventada) (testador),
[11](depuracoes.md#11-dockerfile-com-node_envdevelopment) (auditor),
[13](depuracoes.md#13-guia-status-sent-que-o-banco-não-aceita) e
[14](depuracoes.md#14-guia-recriar-o-banco-de-teste-com-drop) (agente apontou o guia) e
[15](depuracoes.md#15-o-agente-tentou-rm--rf-de-uma-pasta-temporária) (trava).

### 1. [ESCREVER: título curto do momento]
- Data e sessão: [ESCREVER: link para a nota do dia, ex.: sessoes/2026-12-16.md]
- O que a IA propôs: [ESCREVER]
- O que eu fiz: [ESCREVER]
- Por quê: [ESCREVER]
- Quem pegou: [ESCREVER: trava / auditor / testador / eu na revisão]

### 2. [ESCREVER: segundo momento, mesmo formato]

### 3. [ESCREVER: terceiro momento, mesmo formato]