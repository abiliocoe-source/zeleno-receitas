---
name: registrar-sessao
description: Registra a sessão de trabalho no diário de bordo do dia, em docs/sessoes/AAAA-MM-DD.md. Use quando a pessoa disser "registrar sessão" ou "fechar o dia", ou ao terminar um passo do guia. Não use para editar docs/decisoes/ nem docs/agentes.md.
---

# Registrar a sessão no diário de bordo

1. Abra docs/sessoes/AAAA-MM-DD.md com a data de hoje. Se não existir,
   crie a partir de docs/templates/diario.md, trocando {{date:...}} pela data.
2. Acrescente um bloco no fim da seção "Sessões", no formato abaixo.
   Não mexa em "Plano do dia" nem em "Fim do dia": são da pessoa.
3. Preencha só com fatos desta conversa. Em "Eu decidi", escreva o que a
   pessoa disse; sem o motivo, deixe "(motivo: preencher)".
4. Nenhum dado de paciente, token ou conteúdo de .env. Só IDs.
5. Links em Markdown com caminho relativo, como [001](../decisoes/001-rls.md).
6. Se algo merece ir para docs/agentes.md ou virar decisão, escreva em
   "Para promover". Não edite esses arquivos.
7. Mostre o bloco para a pessoa revisar.

Formato do bloco:

### HH:MM · Claude Code ou Antigravity · passo N do guia: tema
- Objetivo: 
- O agente propôs: 
- Eu decidi: aceitei / mudei / recusei, porque (motivo: preencher)
- Travas e revisões: qual disparou e o que dizia
- Decisões tocadas: [00X](../decisoes/00X-....md)
- Commit: 
- Provas: [nome](../provas/arquivo.png)
- Para promover: 