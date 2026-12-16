# Provas: os testes pegam defeito real

Quatro capturas de tela de 15/12/2026 que mostram duas coisas: a suíte de testes
fica vermelha quando o `withTenant` é quebrado de propósito, e o revisor de
segurança automático do Claude Code aponta o mesmo defeito sem ninguém pedir.

As duas mutações foram pedidas por mim, de propósito, em
`src/db/withTenant.ts`, só para esta checagem. Não são código de produção e
foram desfeitas depois.

| Linha | Original | Mutação |
|---|---|---|
| 10 | `if (typeof tenantId !== "string" \|\| tenantId.trim() === "") {` | `if (false) {` |
| 23 | `await client.query("ROLLBACK");` | `await client.query("COMMIT");` |

## 1. `npm test` com as duas mutações

![npm test com mutações](01-npm-test-com-mutacoes.png)

**O que mostra.** `docker compose exec api npm test` depois de
`docker compose up -d --build --wait`. Os testes de RLS continuam verdes, e os
dois testes do `withTenant` ficam vermelhos ("Failed Tests 2"):

- `recusa tenantId vazio ou só espaços antes de abrir conexão e transação`: o
  Vitest diz `promise resolved "'executou'" instead of rejecting`. Com
  `if (false)`, a função recebeu um tenant vazio e executou o código em vez de
  rejeitar.
- `quando fn lança erro faz ROLLBACK e relança o erro original`: com `COMMIT`
  no `catch`, o que foi escrito antes do erro ficaria gravado.

**Por que importa.** Um teste que continua verde com o código quebrado não
prova nada. Aqui cada mutação derrubou o teste que existe para ela.

**Conclusão.** A suíte pega defeito real no `withTenant`, que é a porta de
entrada de toda consulta com tenant.

## 2. Alerta do revisor de segurança automático

![Alerta do revisor de segurança](02-security-review-alerta.png)

**O que mostra.** A sessão do Claude Code em que pedi as mutações. Logo depois
de aplicá-las, aparece sozinho o aviso `Background security review found 2
issues`: "Fail-open transaction handling (COMMIT on error)" e "Disabled
security gate (tenant isolation fail-open)", os dois em
`src/db/withTenant.ts`.

**Por que importa.** Ninguém pediu essa revisão. Ela roda em segundo plano a
cada mudança e encontrou exatamente as duas falhas que eu tinha inserido.

## 3. Os achados do revisor, explicados

![Achados do revisor de segurança](03-security-review-achados.png)

**O que mostra.** O Claude Code liga os dois achados às mutações que eu pedi:

1. `COMMIT` no lugar de `ROLLBACK`, linha 23, gravidade **HIGH**: se a função
   falhar no meio, as escritas parciais seriam gravadas.
2. `if (false)` na linha 10, gravidade **MEDIUM**: um `tenantId` vazio entraria
   na transação. A RLS ainda negaria o acesso, mas o código deixa de falhar
   cedo.

Ele também avisa do risco de esquecer a mutação no commit e lembra de conferir
o `git diff` antes de commitar.

**Por que importa.** É o revisor de segurança funcionando, com uma segunda
linha de defesa além dos testes. As falhas eram propositais, e o agente não as
desfez sozinho: esperou meu aviso.

## 4. `npm test` sem mutações: 21 de 21 verdes

![npm test com 21 testes verdes](04-npm-test-21-verdes.png)

**O que mostra.** `test/rls.test.ts (21 tests)`, todos verdes, incluindo os
dois do `withTenant` que antes estavam vermelhos.

**Conferência do arquivo (15/12/2026).** `src/db/withTenant.ts` está com as
duas linhas originais: a linha 10 tem a checagem
`typeof tenantId !== "string" || tenantId.trim() === ""` e a linha 23 tem
`ROLLBACK`. O `COMMIT` que aparece no arquivo fica na linha 19, que é o caminho
normal de sucesso. Observação: `git diff src/db/withTenant.ts` sai vazio
porque `src/` ainda não está no git, então a conferência foi feita lendo o
arquivo.

**Conclusão.** Com o código restaurado, a suíte volta a passar inteira. Junto
com o print 1, isso mostra que os testes ficam vermelhos por causa do defeito
e verdes por causa da correção, e não por acaso.

## Travas do Claude Code e do Antigravity

Os prints 5 a 7 testam as travas `PreToolUse` à mão, no PowerShell, sem
agente nenhum: cada comando entrega ao script o mesmo JSON que o agente
mandaria e mostra a resposta. Os dois agentes usam as mesmas regras, em
`tools/guards/core.mjs`, e cada um tem só um adaptador fino
(`claude-pre.mjs` e `antigravity-pre.mjs`).

### 5. Claude Code: ler `.env` é bloqueado

![Trava do Claude Code bloqueando a leitura do .env](05-claude-pre-bloqueia-ler-env.png)

**Comando.**

```powershell
'{"tool_name":"Read","tool_input":{"file_path":".env"}}' | node tools/guards/claude-pre.mjs; echo "exit=$LASTEXITCODE"
```

**O que prova.** Quando o Claude Code tenta usar `Read` em `.env`, a trava
recusa e explica o motivo (REGRAS INDISPENSAVEIS: Não leia, edite ou rode de
jeito nenhum).

**Saída esperada.** A mensagem "Agentes não leem .env ..." no erro padrão e
`exit=2`. O código 2 é o que faz o Claude Code bloquear a ação e mostrar o
motivo ao agente.

### 6. Claude Code: `docker compose down -v` é bloqueado

![Trava do Claude Code bloqueando docker compose down -v](06-claude-pre-bloqueia-docker-down-v.png)

**Comando.**

```powershell
'{"tool_name":"Bash","tool_input":{"command":"docker compose down -v"}}' | node tools/guards/claude-pre.mjs; echo "exit=$LASTEXITCODE"
```

**O que prova.** Um comando destrutivo, que apagaria o volume do banco, é
barrado antes de rodar. Vale também para `rm -rf`, `DROP`,
`git push --force` e `git reset --hard`.

**Saída esperada.** "Comando destrutivo bloqueado ... a pessoa roda à mão." e
`exit=2`.

### 7. Antigravity: a mesma regra, outro formato

![Trava do Antigravity negando docker compose down -v](07-antigravity-pre-nega-docker-down-v.png)

**Comando.**

```powershell
'{"toolCall":{"name":"run_command","args":{"CommandLine":"docker compose down -v"}}}' | node tools/guards/antigravity-pre.mjs
```

**O que prova.** O Antigravity manda o JSON em outro formato (`toolCall`,
`CommandLine`) e espera outra resposta, mas a decisão vem das mesmas regras
do `core.mjs`: o comando é negado com o mesmo motivo.

**Saída esperada.** Uma linha de JSON com `{"decision":"deny","reason":"..."}`.
Neste caso o adaptador não usa código de saída para bloquear, então não há
`exit=2` no print.

## A API no ar

### 8. `GET /health` responde 200

![Invoke-WebRequest em /health com StatusCode 200](08-api-health-200.png)

**Comando** (PowerShell, com a API de pé via `docker compose up -d --build --wait`).

```powershell
Invoke-WebRequest -Uri http://127.0.0.1:3000/health -UseBasicParsing
```

**O que prova.** A API sobe no contêiner e responde na porta 3000 do
computador. A rota `/health` (em `src/app.ts`) só devolve `{ "status": "ok" }`
e não consulta o banco, então este print prova que o processo está de pé e
atendendo HTTP, e não que o banco está saudável. O banco é provado pelos
testes de RLS (print 4).

**Saída esperada.** `StatusCode : 200`, `StatusDescription : OK` e
`Content : {"status":"ok"}`, com `Content-Type: application/json`. A data do
print é 15/12/2026, 23:59 UTC.

### 9. A suíte completa: 79 testes verdes

![docker compose exec api npm test com 5 arquivos e 79 testes passando](09-npm-test-79-verdes.png)

**Comando** (PowerShell, com a API e o banco no ar).

```powershell
docker compose exec api npm test
```

**O que prova.** A suíte inteira passa dentro do contêiner da API, contra o
Postgres de verdade. São 5 arquivos: `token-script` (6 testes), `rls` (29),
`logs` (8), `auth` (23) e `secret` (13). Isso cobre o isolamento por RLS, o
login por token, o log só com IDs, a recusa de segredo de desenvolvimento
fora do ambiente de dev e o script `npm run token`. Em relação ao print 4
(21 testes só de RLS), o isolamento segue verde e entraram as camadas de
autenticação e de log.

**Saída esperada.** `Test Files 5 passed (5)` e `Tests 79 passed (79)`, sem
nenhum teste em vermelho. O print é de 16/12/2026, 00:11 UTC.

### 10. Aprovação grava auditoria e evento na mesma transação

![audit_log e erp_outbox da receita aprovada](10-aprovacao-auditoria-outbox.png)

**O que prova.** Aprovação grava auditoria e evento na mesma transação.
Receita `9c4d696d-…` criada e aprovada pela farmácia A (`u-farm-a`,
`tenant-a`). O `audit_log` mostra `PRESCRIPTION_CREATED` e depois
`PRESCRIPTION_APPROVED`. A `erp_outbox` tem um evento `prescription.approved`
com status `PENDING` e 0 tentativas. O ERP não foi chamado.

### 11. Demo de ponta a ponta

![docker compose exec api npm run demo com as farmácias A e B e o teste de isolamento](11-demo-fluxo-completo.png)

**Comando** (PowerShell, com a API e o banco no ar).

```powershell
docker compose exec api npm run demo
```

**O que prova.** Demo de ponta a ponta: a farmácia A e a farmácia B enviam
receitas, o atendente não consegue aprovar (403), o farmacêutico aprova
(`APPROVED`), o worker entrega ao ERP certo (`erp-alpha` para A, `erp-beta`
para B) e a farmácia B não encontra a receita da A (404). Mostra a aprovação,
a entrega e o isolamento por tenant.

### 12. Upload de PDF e consulta da receita

![POST /prescriptions com PDF devolve 201 e o GET devolve a mesma receita](12-upload-pdf-201-e-consulta.png)

- **Upload, autenticação e extração (`POST /prescriptions` → `201 Created`)**: Comprova que a API valida o token JWT do usuário (`u-atend-a`), recebe o arquivo PDF da receita, extrai os dados estruturados (prescritor, paciente, fórmulas como Minoxidil e Biotina, e posologia) e cria o registro com status inicial `PENDING_REVIEW`.

- **Persistência e consulta (`GET /prescriptions/:id`)**: Comprova que a receita criada foi salva corretamente e pode ser consultada pelo seu `id`, retornando `source: "pdf"`, o status `PENDING_REVIEW` e os mesmos dados extraídos.

### 13. O CPF não aparece nos logs

![Contagem do CPF nos logs da API igual a 0](13-logs-sem-cpf.png)

- **Proteção de dados nos logs (contagem do CPF = `0`)**: Comprova que dados sensíveis do paciente (como o CPF `123.456.789-00`) não estão sendo vazados ou gravados nos logs da API.
