import type { ErpAdapter, ReceitaParaErp } from "./types.ts";

// ERP falso. Formato dele: pedido plano, campos em português.
export type PedidoAlpha = {
  referencia: string;
  paciente_nome: string;
  paciente_cpf: string;
  paciente_nascimento: string;
  crm: string;
  emitida_em: string;
  itens: {
    descricao: string;
    via: string;
    quantidade: string;
    posologia: string;
    componentes: { nome: string; dose: string; qsp: boolean }[];
  }[];
};

export function montarPedidoAlpha({ prescriptionId, dados }: ReceitaParaErp): PedidoAlpha {
  return {
    referencia: prescriptionId,
    paciente_nome: dados.patient.name,
    paciente_cpf: dados.patient.cpf,
    paciente_nascimento: dados.patient.birthDate,
    crm: `${dados.prescriber.crm.number}/${dados.prescriber.crm.uf}`,
    emitida_em: dados.issuedAt,
    itens: dados.formulas.map((f) => ({
      descricao: f.name,
      via: f.route,
      quantidade: f.quantity,
      posologia: f.posology,
      componentes: f.components.map((c) => ({ nome: c.name, dose: `${c.amount.value} ${c.amount.unit}`, qsp: c.qsp })),
    })),
  };
}

export class ErpAlpha implements ErpAdapter {
  readonly name = "erp-alpha";
  // Em memória, por chave de idempotência: some quando o processo reinicia.
  readonly recebidos = new Map<string, PedidoAlpha>();

  async send(receita: ReceitaParaErp, chave: string): Promise<void> {
    if (this.recebidos.has(chave)) return;
    this.recebidos.set(chave, montarPedidoAlpha(receita));
  }
}
