import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ErpAlpha, montarPedidoAlpha } from "../src/erp/erp-alpha.ts";
import { ErpBeta, montarPedidoBeta } from "../src/erp/erp-beta.ts";
import { getErpAdapter } from "../src/erp/registry.ts";
import type { ReceitaParaErp } from "../src/erp/types.ts";
import { lerExemplo } from "./fixtures/receitas.ts";

// Adaptadores de ERP e registry: sem banco. Os valores esperados saem de test/fixtures.
const receita = (n: 1 | 2): ReceitaParaErp => ({ prescriptionId: randomUUID(), dados: lerExemplo(n).json });

describe("formato do pedido do erp-alpha", () => {
  it("monta o pedido plano em português com todos os campos do exemplo 1", () => {
    const r = receita(1);
    const d = lerExemplo(1).json;
    const comp = (f: number, c: number, dose: string, qsp: boolean) => ({ nome: d.formulas[f].components[c].name, dose, qsp });

    expect(montarPedidoAlpha(r)).toStrictEqual({
      referencia: r.prescriptionId,
      paciente_nome: d.patient.name,
      paciente_cpf: d.patient.cpf,
      paciente_nascimento: d.patient.birthDate,
      crm: "000123/SP",
      emitida_em: "2026-12-07",
      itens: [
        {
          descricao: d.formulas[0].name,
          via: "oral",
          quantidade: d.formulas[0].quantity,
          posologia: d.formulas[0].posology,
          componentes: [comp(0, 0, "2.5 mg", false), comp(0, 1, "5 mg", false), comp(0, 2, "15 mg", false), comp(0, 3, "1 cápsula", true)],
        },
        {
          descricao: d.formulas[1].name,
          via: "topical",
          quantidade: d.formulas[1].quantity,
          posologia: d.formulas[1].posology,
          componentes: [comp(1, 0, "5 %", false), comp(1, 1, "10 %", false), comp(1, 2, "100 mL", true)],
        },
      ],
    });
  });

  it("não inclui no pedido campos que o erp-alpha não conhece, como as observações do farmacêutico", () => {
    const r = receita(2);
    expect(r.dados.pharmacistNotes).toBeDefined(); // controle: o exemplo 2 tem o campo
    const pedido = montarPedidoAlpha(r);
    expect(Object.keys(pedido).sort()).toEqual(
      ["crm", "emitida_em", "itens", "paciente_cpf", "paciente_nascimento", "paciente_nome", "referencia"],
    );
    expect(JSON.stringify(pedido).includes(r.dados.pharmacistNotes!)).toBe(false);
  });
});

describe("formato do pedido do erp-beta", () => {
  it("monta o pedido aninhado em inglês, com o documento só em dígitos, para o exemplo 2", () => {
    const r = receita(2);
    const d = lerExemplo(2).json;
    const ing = (i: number, value: number, unit: string, fillToAmount: boolean) => ({
      substance: d.formulas[0].components[i].name,
      value,
      unit,
      fillToAmount,
    });

    expect(montarPedidoBeta(r)).toStrictEqual({
      order: {
        externalId: r.prescriptionId,
        issuedOn: "2026-12-07",
        customer: { fullName: d.patient.name, document: "98765432111", dateOfBirth: d.patient.birthDate },
        doctor: { name: d.prescriber.name, license: { state: "RJ", number: "000456" } },
        lines: [
          {
            product: d.formulas[0].name,
            administration: "oral",
            amount: d.formulas[0].quantity,
            directions: d.formulas[0].posology,
            ingredients: [ing(0, 300, "mg", false), ing(1, 200, "mg", false), ing(2, 15, "mg", false), ing(3, 1, "dose (2 cápsulas)", true)],
          },
        ],
      },
    });
  });

  it("gera uma linha por fórmula, na ordem da receita, para o exemplo 1", () => {
    const d = lerExemplo(1).json;
    expect(montarPedidoBeta(receita(1)).order.lines.map((l) => l.product)).toEqual([d.formulas[0].name, d.formulas[1].name]);
  });
});

describe.each([
  { nome: "erp-alpha", criar: () => new ErpAlpha(), montar: montarPedidoAlpha },
  { nome: "erp-beta", criar: () => new ErpBeta(), montar: montarPedidoBeta },
])("idempotência do $nome", ({ criar, montar }) => {
  it("ignora o segundo envio com a mesma chave, resolvendo como sucesso e mantendo o primeiro pedido", async () => {
    const erp = criar();
    const primeira = receita(1);
    const chave = randomUUID();

    await erp.send(primeira, chave);
    await expect(erp.send(receita(2), chave)).resolves.toBeUndefined();

    expect([...erp.recebidos.entries()]).toEqual([[chave, montar(primeira)]]);
  });

  it("grava outro pedido quando a chave é diferente, mesmo com a mesma receita", async () => {
    const erp = criar();
    const r = receita(1);
    const [k1, k2] = [randomUUID(), randomUUID()];

    await erp.send(r, k1);
    await erp.send(r, k2);

    expect([...erp.recebidos.entries()]).toEqual([
      [k1, montar(r)],
      [k2, montar(r)],
    ]);
  });
});

describe("registry de ERPs", () => {
  it.each([
    { nome: "erp-alpha", classe: ErpAlpha },
    { nome: "erp-beta", classe: ErpBeta },
  ])("resolve $nome para o seu adaptador, sempre a mesma instância", ({ nome, classe }) => {
    const adaptador = getErpAdapter(nome);
    expect(adaptador).toBeInstanceOf(classe);
    expect(adaptador!.name).toBe(nome);
    expect(getErpAdapter(nome)).toBe(adaptador);
  });

  it.each(["erp-gama", "", "ERP-ALPHA", " erp-alpha", "__proto__", "toString"])("devolve undefined para o nome desconhecido %j", (nome) => {
    expect(getErpAdapter("erp-alpha")).toBeDefined(); // controle
    expect(getErpAdapter(nome)).toBeUndefined();
  });
});
