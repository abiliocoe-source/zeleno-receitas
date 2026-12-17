Provada por: [test/auth.test.ts](../../test/auth.test.ts), [test/secret.test.ts](../../test/secret.test.ts), [test/token-script.test.ts](../../test/token-script.test.ts) e [test/regras/papel.test.ts](../../test/regras/papel.test.ts); provas [9](../provas/PROVAS-EXPLICADAS.md#9-a-suíte-completa-79-testes-verdes) e [11](../provas/PROVAS-EXPLICADAS.md#11-demo-de-ponta-a-ponta)

**Contexto.** O projeto permite simular o usuário autenticado com `{ userId, tenantId, role }` para facilitar o desenvolvimento e a avaliação.

**Decisão.**

- A API usa JWT HS256 verificado pela biblioteca `jose`, com segredo de desenvolvimento configurado no `docker-compose`.

- `tenantId` e `role` vêm exclusivamente do token verificado (`request.auth`), nunca do corpo, da URL ou de um header solto.

- O comando `npm run token` gera rapidamente um token válido para qualquer usuário do seed.

**Prós**

- Os testes de papel e isolamento acabam exercitando o mesmo fluxo de verificação usado pela API em execução, isso garante uma paridade com produção.

**Contras**

- O uso de segredo compartilhado e sem expiração curta impede que essa configuração vá direto para produção. Limitando-se apenas para desenvolvimento.

Usar JWT em vez de header de texto na simulação de usuário respeita uma barreira de segurança da produção, se outro `tenantId` for enviado no corpo da requisição (como tentativa de vazamento de dados) a API ignora o payload, e usa apenas o que esta assinado no token. Mantendo o ambiente simples de testar em abrir mão do fluxo de autenticação pedido
