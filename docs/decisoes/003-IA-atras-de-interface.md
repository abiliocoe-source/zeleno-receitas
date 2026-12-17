Provada por: [test/extractor.test.ts](../../test/extractor.test.ts), [test/regras/ia-nao-aprova.test.ts](../../test/regras/ia-nao-aprova.test.ts) e [test/prescriptions-approve.test.ts](../../test/prescriptions-approve.test.ts); prova [12](../provas/PROVAS-EXPLICADAS.md#12-upload-de-pdf-e-consulta-da-receita)

**Contexto.** O projeto aceita tanto um provedor de IA real quanto um mock, mas exige a garantia absoluta de que a IA nunca aprove uma receita sozinha.

**Decisão.**

- `PrescriptionExtractor.extract()` devolve `unknown`, e um schema Zod define o que é válido, sem utilizar nenhum campo de status, garantindo que o contrato seja validade por schema.

- No repositorio, o `MockExtractor` vem ativo por padrão e já reconhece as duas receitas de exemplo do projeto.

- Dividi a regra de "nunca aprova" em 4 camadas, o schema não aceita status, o status inicial vem do banco, `approvePrescription()` exige o papel `pharmacist` e o banco impõe o `CHECK aprovada_tem_autor`.

- Um hook dos agentes impede escrever `APPROVED` fora desses pontos permitidos.

**Prós**

- Testes e avaliação rodam localmente, sem depender de chave de API ou rede.
- Trocar de provedor (de mock para uma IA real) exige apenas implementar e trocar uma classe. Por isso implementei com Claude Code e Antigravity nos meus testes.

**Contras**

- O mock valida o fluxo, mas não mede a qualidade de extração de um modelo real em receitas variadas.

Isolar a IA atrás de uma interface com travas em código foi uma escolha essencial para que a aprovação clinica não venha de um prompt e sim de mãos humanas. Mesmo que um modelo real alucine e tente devolver `"status": "APPROVED"` no JSON, o schema Zod ignora o campo e o banco ainda exige a ação de um farmacêutico.