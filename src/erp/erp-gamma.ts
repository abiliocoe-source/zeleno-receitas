import type { ErpAdapter, ReceitaParaErp } from "./types.ts";

// ERP falso. Formato dele: cliente e prescritor em blocos, CPF só com dígitos,
// registro "CRM-UF número" e dose como "valor unidade".
export type PedidoGamma = {
  pedidoId: string;
  emissao: string;
  cliente: { nome: string; cpf: string; nascimento: string };
  prescritor: { nome: string; registro: string };
  formulas: {
    nome: string;
    via: string;
    quantidade: string;
    modoDeUso: string;
    ativos: { ativo: string; dose: string; qsp: boolean }[];
  }[];
};

export function montarPedidoGamma({ prescriptionId, dados }: ReceitaParaErp): PedidoGamma {
  return {
    pedidoId: prescriptionId,
    emissao: dados.issuedAt,
    cliente: {
      nome: dados.patient.name,
      cpf: dados.patient.cpf.replace(/\D/g, ""),
      nascimento: dados.patient.birthDate,
    },
    prescritor: {
      nome: dados.prescriber.name,
      registro: `CRM-${dados.prescriber.crm.uf} ${dados.prescriber.crm.number}`,
    },
    formulas: dados.formulas.map((f) => ({
      nome: f.name,
      via: f.route,
      quantidade: f.quantity,
      modoDeUso: f.posology,
      ativos: f.components.map((c) => ({ ativo: c.name, dose: `${c.amount.value} ${c.amount.unit}`, qsp: c.qsp })),
    })),
  };
}

export class ErpGamma implements ErpAdapter {
  readonly name = "erp-gamma";
  // Em memória, por chave de idempotência: some quando o processo reinicia.
  readonly recebidos = new Map<string, PedidoGamma>();

  async send(receita: ReceitaParaErp, chave: string): Promise<void> {
    if (this.recebidos.has(chave)) return;
    this.recebidos.set(chave, montarPedidoGamma(receita));
  }
}
