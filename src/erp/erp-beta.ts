import type { ErpAdapter, ReceitaParaErp } from "./types.ts";

// ERP falso. Formato dele: pedido aninhado, campos em inglês, documento só com dígitos.
export type PedidoBeta = {
  order: {
    externalId: string;
    issuedOn: string;
    customer: { fullName: string; document: string; dateOfBirth: string };
    doctor: { name: string; license: { state: string; number: string } };
    lines: {
      product: string;
      administration: string;
      amount: string;
      directions: string;
      ingredients: { substance: string; value: number; unit: string; fillToAmount: boolean }[];
    }[];
  };
};

export function montarPedidoBeta({ prescriptionId, dados }: ReceitaParaErp): PedidoBeta {
  return {
    order: {
      externalId: prescriptionId,
      issuedOn: dados.issuedAt,
      customer: {
        fullName: dados.patient.name,
        document: dados.patient.cpf.replace(/\D/g, ""),
        dateOfBirth: dados.patient.birthDate,
      },
      doctor: {
        name: dados.prescriber.name,
        license: { state: dados.prescriber.crm.uf, number: dados.prescriber.crm.number },
      },
      lines: dados.formulas.map((f) => ({
        product: f.name,
        administration: f.route,
        amount: f.quantity,
        directions: f.posology,
        ingredients: f.components.map((c) => ({
          substance: c.name,
          value: c.amount.value,
          unit: c.amount.unit,
          fillToAmount: c.qsp,
        })),
      })),
    },
  };
}

export class ErpBeta implements ErpAdapter {
  readonly name = "erp-beta";
  // Em memória, por chave de idempotência: some quando o processo reinicia.
  readonly recebidos = new Map<string, PedidoBeta>();

  async send(receita: ReceitaParaErp, chave: string): Promise<void> {
    if (this.recebidos.has(chave)) return;
    this.recebidos.set(chave, montarPedidoBeta(receita));
  }
}
