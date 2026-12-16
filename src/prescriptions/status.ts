// Os status de uma receita, iguais ao CHECK de db/migrations/001_init.sql.
export const STATUS = {
  PENDING_REVIEW: "PENDING_REVIEW",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
} as const;

export type StatusDaReceita = (typeof STATUS)[keyof typeof STATUS];
