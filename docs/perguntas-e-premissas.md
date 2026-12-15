---
tipo: entrega
---
# Perguntas e premissas

Perguntas enviadas ao Lucas em [data]. Onde não houve resposta, vale a premissa,
e a última coluna diz onde ela aparece no projeto.

| Pergunta | Resposta do Lucas ou premissa assumida | Onde afeta |
| --- | --- | --- |
| Isolamento: RLS, schema ou banco por farmácia? | Premissa: RLS num banco compartilhado | db/migrations, decisão 001, teste de isolamento |
| ERP fora do ar depois da aprovação | Premissa: a receita continua aprovada; o envio vai pela outbox, com reenvio e chave de idempotência | src/outbox, src/erp, decisão 002 |
| O farmacêutico corrige o que a IA extraiu? | Premissa: aprova como está; correção com as duas versões guardadas fica para produção | rota de aprovação, README (produção) |
| O que conta como dado sensível no log | Premissa: a receita inteira; o log leva só IDs e eventos | src/logging, decisão 005, teste de logs |
| Onde fica a linha entre agente e revisão humana | Premissa: travas barram o que é caro e invisível; o resto passa por revisão e git diff | AGENTS.md, tools/guards, docs/agentes.md |
| Receita de outra farmácia: 404 ou 403? | Premissa: 404, para não revelar que o ID existe | rota GET e approve, teste de isolamento |
| De onde vem o tenant em produção | Premissa: só do token verificado | src/auth, decisão 004 |