import { describe, expect, it } from "vitest";
import { MockExtractor, TextoNaoReconhecido } from "../src/prescriptions/extractor.ts";
import { carregarCatalogo } from "../src/prescriptions/mock-catalog.ts";
import { ExtractedPrescription } from "../src/prescriptions/schema.ts";
import { PASTA_FIXTURES, lerExemplo } from "./fixtures/receitas.ts";

// Decisão 003: a IA nunca aprova e nada que ela devolve é confiável até passar pelo schema.
// Sem banco: o extrator e o schema são testados de verdade (nada mockado).
const extrator = () => new MockExtractor(carregarCatalogo(PASTA_FIXTURES));
const exemplos = [1, 2] as const;

describe("MockExtractor", () => {
  it.each(exemplos)("devolve exatamente o JSON esperado para o texto do exemplo %i", async (n) => {
    const { txt, json } = lerExemplo(n);
    expect(await extrator().extract(txt)).toEqual(json);
  });

  it("devolve um clone: alterar o retorno não altera o catálogo", async () => {
    const { txt, json } = lerExemplo(1);
    const ex = extrator();
    const primeiro = (await ex.extract(txt)) as any;
    primeiro.patient.name = "ALTERADO";
    primeiro.formulas.length = 0;
    expect(await ex.extract(txt)).toEqual(json); // controle: o catálogo segue intacto
  });

  it.each(["Receita sem identificação do prescritor", "", "CRM-MG 999999", "CRM-SP 999999"])(
    "recusa com TextoNaoReconhecido o texto sem CRM conhecido: %j",
    async (texto) => {
      await expect(extrator().extract(texto)).rejects.toBeInstanceOf(TextoNaoReconhecido);
      // controle: um texto com CRM conhecido é reconhecido pelo mesmo extrator
      await expect(extrator().extract("CRM-SP 000123")).resolves.toEqual(lerExemplo(1).json);
    },
  );

  it.each(["CRM-SP 000123", "CRM SP 000123", "crm-sp 000123", "Crm sp 000123", "CRM/SP 000123"])(
    "reconhece o CRM em maiúsculas, minúsculas e com espaço ou hífen: %j",
    async (trecho) => {
      expect(await extrator().extract(`Dra. Fulana, ${trecho}, receita`)).toEqual(lerExemplo(1).json);
    },
  );
});

describe("ExtractedPrescription (schema)", () => {
  it.each(exemplos)("aceita o JSON esperado do exemplo %i", (n) => {
    expect(ExtractedPrescription.safeParse(lerExemplo(n).json).success).toBe(true);
  });

  // Cada caso altera uma cópia do exemplo 1; o controle positivo é a cópia sem alteração.
  const recusas: { nome: string; alterar: (r: any) => void }[] = [
    { nome: 'campo "status" com APPROVED', alterar: (r) => (r.status = "APPROVED") },
    { nome: 'campo "status" com PENDING_REVIEW', alterar: (r) => (r.status = "PENDING_REVIEW") },
    { nome: 'campo "status" com valor qualquer', alterar: (r) => (r.status = "qualquer") },
    { nome: "campo extra aninhado em patient", alterar: (r) => (r.patient.extra = "x") },
    { nome: "campo extra aninhado em amount", alterar: (r) => (r.formulas[0].components[0].amount.extra = 1) },
    { nome: "formulas vazio", alterar: (r) => (r.formulas = []) },
    { nome: "componente sem amount", alterar: (r) => delete r.formulas[0].components[0].amount },
    { nome: "amount.value negativo", alterar: (r) => (r.formulas[0].components[0].amount.value = -1) },
    { nome: "amount.value zero", alterar: (r) => (r.formulas[0].components[0].amount.value = 0) },
    { nome: "data fora do formato ISO (issuedAt)", alterar: (r) => (r.issuedAt = "07/12/2026") },
    { nome: "data fora do formato ISO (birthDate)", alterar: (r) => (r.patient.birthDate = "14/05/1988") },
    { nome: "route fora do enum", alterar: (r) => (r.formulas[0].route = "intravenous") },
    { nome: "uf com 3 letras", alterar: (r) => (r.prescriber.crm.uf = "SPP") },
  ];

  it.each(recusas)("recusa $nome", ({ alterar }) => {
    const base = lerExemplo(1).json;
    expect(ExtractedPrescription.safeParse(structuredClone(base)).success).toBe(true); // controle
    const alterado = structuredClone(base);
    alterar(alterado);
    expect(ExtractedPrescription.safeParse(alterado).success).toBe(false);
  });
});
