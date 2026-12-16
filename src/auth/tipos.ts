import type pg from "pg";

export const PAPEIS = ["pharmacist", "attendant"] as const;
export type Papel = (typeof PAPEIS)[number];

// Vem SÓ do token verificado (nunca do corpo, da URL ou de um header solto).
export type Auth = { userId: string; tenantId: string; role: Papel };

declare module "fastify" {
  interface FastifyRequest {
    auth: Auth | null;
  }
  interface FastifyInstance {
    db: pg.Pool;
  }
}
