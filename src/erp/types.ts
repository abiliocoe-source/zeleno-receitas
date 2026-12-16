import type { ExtractedPrescriptionData } from "../prescriptions/schema.ts";

export type ReceitaParaErp = {
  prescriptionId: string;
  dados: ExtractedPrescriptionData; // dado de paciente: nunca em log
};

// O worker só conhece esta interface. O formato do pedido é assunto de cada adaptador.
export interface ErpAdapter {
  readonly name: string;
  // Entrega a receita. Chamar de novo com a mesma chave de idempotência não cria outro pedido
  // e resolve como sucesso. Qualquer rejeição é tratada como falha (o worker agenda nova tentativa).
  send(receita: ReceitaParaErp, chave: string): Promise<void>;
}
