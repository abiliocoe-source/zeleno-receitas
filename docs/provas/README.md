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
