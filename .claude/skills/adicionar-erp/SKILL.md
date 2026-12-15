---
name: adicionar-erp
description: Adiciona um ERP de farmácia novo como adaptador (por exemplo, erp-gamma). Use quando pedirem para integrar, plugar ou suportar um ERP novo. Não use para mudar a aprovação de receitas nem o formato de um ERP que já existe.
---

# Adicionar um ERP novo

Objetivo: o ERP novo entra sem mudar nada em src/prescriptions/.

1. Leia src/erp/types.ts (interface ErpAdapter) e um adaptador pronto, como src/erp/erp-alpha.ts.
2. Crie src/erp/<nome>.ts implementando ErpAdapter: monte o pedido no formato desse ERP
   e use a chave de idempotência recebida.
3. Registre o adaptador em src/erp/registry.ts.
4. Escreva test/erp-<nome>.test.ts no estilo de test/fluxo-erp.test.ts: crie no banco de teste
   um tenant que use o ERP novo, aprove uma receita dele e confira que ela chega ao ERP novo
   e a nenhum outro.
5. Rode npm run typecheck e npm test.

Pronto quando: os testes passam e git diff --stat não mostra nada em src/prescriptions/.
Se for preciso mexer em src/prescriptions/, pare e explique o motivo para a pessoa.