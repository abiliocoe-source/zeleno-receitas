// Os status de uma receita, iguais ao CHECK de db/migrations/001_init.sql.
export const STATUS = {
  PENDING_REVIEW: "PENDING_REVIEW",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
} as const;

export type StatusDaReceita = (typeof STATUS)[keyof typeof STATUS];

// O único status em que o worker pode entregar a receita ao ERP. Fica aqui para o worker ler sem escrever o nome.
export const STATUS_QUE_VAI_AO_ERP = STATUS.APPROVED;
