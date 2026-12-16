# Regras para agentes

API multi-tenant para farmácias de manipulação. Recebe uma receita em pdf ou texto, IA extrai dados, receita fica PENDING\_REVIEW (esperando aprovação humana), um farmacêutico aprova e a receita depois de aprovada vai para o ERP configurado da farmácia.

## REGRAS INDISPENSAVEIS:

#### **Isolamento**:

* **Isolamento** pertence ao **banco**. **TODO** acesso a dados de farmácia roda **dentro de withTenant(tenantId, fn)**. o **Postgres (RLS) que esconde** os dados das outras.

#### **Aprovações**:

* A IA **NUNCA** aprova. **approvePrescription()** só é chamada por quem tem papel pharmacist, **MUDA** o status para **APPROVED**.
* A aprovação **não** chama o ERP. Ela **grava status**, **auditoria** e um **evento na outbox  na mesma transação**. Quem entrega é o **worker.**

#### **Tenant e papel**:

* **Tenant e papel** vem **apenas do token verificado**. **NUNCA** do corpo, da URL ou de um header solto.

#### **Diretrizes dos Logs**:

* Log **APENAS** com IDs **(requestId, tenantId, userId, prescriptionId)**.
* **Nunca**: nome, CPF, data de nascimento, texto da receita, corpo da requisicao ou 'detail' de erro do Postgres



#### **ERP novo**:

* ERP **novo** = **adaptador novo** em **src/erp/ + uma linha no registry**. **NADA** muda em **src/prescriptions/.**

#### **Não leia, edite ou rode de jeito nenhum**:

* **Não** leia nem edite **.env.** **Não** rode comandos destrutivos **(docker compose down -v,
DROP, git push --force, git reset --hard).**

#### **Mudou comportamento:**

* Mudou comportamento, escreve teste. Pronto = npm run typecheck e npm test verdes.



## Onde fica cada coisa:

* src/auth: verificação do token.
* src/db: pool e withTenant.
* src/prescriptions: rotas, extrator de IA (interface + mock), aprovação e status.
* src/erp: interface ErpAdapter, adaptadores e registry. src/outbox: worker.
* db/migrations: SQL versionado. Nunca edite uma migration já commitada; crie outra.

## Comandos

Subir tudo, testes e token já funcionam. A demo ainda depende das rotas de receitas e da aprovação.

* Subir tudo: docker compose up -d --build --wait
* Testes: docker compose exec api npm test
* Token de teste: docker compose exec api npm run -s token -- u-farm-a (o -s esconde o cabeçalho do npm e imprime só o token)
* Fluxo completo: docker compose exec api npm run demo (a criar)

## Como trabalhar

* Mostre o plano antes de editar. Passos pequenos. Sempre me resumindo o que vai fazer
* Se uma regra indispensável atrapalhar, pare e pergunte. **Nunca** contorne uma regra.
* Dúvida sobre Fastify, Zod, pino, Vitest ou pg: consulte a documentação atual
pelo Context7, se estiver instalado.

## Ajudantes (mesmo nome no Claude Code e no Antigravity)

* ERP novo: skill adicionar-erp. Rota nova: skill nova-rota-segura (a criar).
* Testes novos ou mudança de regra: subagente testador.
* Antes de commitar mudanças em db/, src/ ou nos logs: subagente auditor-multi-tenant.
* No fim de cada passo: skill registrar-sessao.

## Memória do projeto (docs/, aberta no Obsidian)

* No início de cada sessão, leia o diário de hoje, docs/sessoes/AAAA-MM-DD.md,
se existir. A seção "Plano do dia" diz o que a pessoa quer fazer.
* Antes de mudar uma área, leia a decisão dela em docs/decisoes/:
001 RLS, 002 outbox e ERP, 003 IA, 004 token, 005 logs.
Se a mudança contrariar uma decisão, pare e pergunte.
* docs/decisoes/, docs/agentes.md, docs/perguntas-e-premissas.md e o README
são escritos pela pessoa. Agentes só sugerem texto no chat.
* Agentes escrevem na vault só no diário do dia, pela skill registrar-sessao,
e só dentro da seção "Sessões".
* Links em Markdown com caminho relativo, nunca \[\[wikilink]].
* **Nada de dado de paciente, token ou conteúdo de .env nas notas (regras de Logs e de não ler .env).**

