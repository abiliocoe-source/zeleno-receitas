Provada por: [test/outbox-worker.test.ts](../../test/outbox-worker.test.ts), [test/regras/fluxo-erp.test.ts](../../test/regras/fluxo-erp.test.ts), [test/fluxo-erp.test.ts](../../test/fluxo-erp.test.ts), [test/erp.test.ts](../../test/erp.test.ts) e [test/erp-gamma.test.ts](../../test/erp-gamma.test.ts); provas [10](../provas/PROVAS-EXPLICADAS.md#10-aprovação-grava-auditoria-e-evento-na-mesma-transação), [17](../provas/PROVAS-EXPLICADAS.md#17-a-demo-de-ponta-a-ponta-rodada-junto-com-o-mcp) e [24 a 27](../provas/PROVAS-EXPLICADAS.md#o-erp-gamma-começa-vermelho)

**Contexto.** Cada farmácia integra com um ERP diferente (`erp-alpha` ou `erp-beta`), e o projeto exige que novos ERPs possam ser adicionados no futuro sem mexer no fluxo de aprovação.

**Decisão.**

- Na aprovação, a API grava o status, a auditoria e um evento na tabela `erp_outbox` tudo na mesma transação, sem importar nada de `src/erp/` (proibido). Isso torna a **transação única** na aprovação. 

- Um worker busca eventos pendentes com `FOR UPDATE SKIP LOCKED` e chama o adaptador do ERP do tenant usando o `id` do evento, causando uma entre assíncrona e mais efetiva. 

- Dependendo da resposta, o worker agenda uma nova tentativa a um evento marcando-o como `SENT` ou encerra como `FAILED` após 5 falhas.

- Para suportar um ERP novo, precisa apenas criar um adaptador e registra-lo em uma linha no `registry`.

**Prós**

- A Aprovação e pedido nunca divergem cria uma consistência garantida: ou os dois são gravados, ou nenhum.

- A skill `adicionar-erp` permitir plugar um ERP novo sem alterar uma linha em `src/prescriptions/` torna possível um "baixo acoplamento".

**Contras**

- O envio ao ERP acontece segundos depois da aprovação, e o ERP de destino precisa respeitar a chave de idempotência para evitar pedidos duplicados. Fazendo a entrega **eventual**.

Escolhi o padrão de outbox com adaptadores para evitar que a instabilidade de um ERP externo trave ou corrompa a aprovação de uma receita. Se levarmos em conta que o `erp-alpha` saia do ar por alguns minutos, o farmacêutico ainda aprova normalmente e o worker reenvia o pedido assim que o sistema voltar. 
