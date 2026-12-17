Provada por: [test/logs.test.ts](../../test/logs.test.ts), [test/prescriptions-logs.test.ts](../../test/prescriptions-logs.test.ts) e [test/regras/logs-sem-pii.test.ts](../../test/regras/logs-sem-pii.test.ts); prova [13](../provas/PROVAS-EXPLICADAS.md#13-o-cpf-não-aparece-nos-logs)

**Contexto.** O projeto exige rastreabilidade das operações, mas proíbe que qualquer dado de paciente ou conteúdo de receita apareça nos logs.

**Decisão.**

- Os serializers criam uma allowlist com  `requestId`, `tenantId`, `userId`, `prescriptionId`, método, rota, status e tempo de resposta.

- O `redact` cria uma camada extra de protecao se mantendo ativo caso algo escape.

- O tratador de erro retorna uma mensagem generica ao cliente e registra apenas `code` e `constraint` do Postgres, nunca `detail`.

**Prós**

- Segurança padronizada com qualquer campo novo ficando fora do log automaticamente ate ser liberado

- Os hooks usados bloqueiam os agentes de proverem `console.log` contendo `body`, `cpf` ou `patient`.

**Contras**

- Investigar problemas com dados específicos exige consultar o banco, e não apenas ler os logs, tornando a depuração mais devagar e menos intuitiva.

Logs por allowlist previnem ter que ficar tentando lembrar todos os campos sensíveis para bloquear (que pode causar uma falha) conforme o sistema for crescendo.
