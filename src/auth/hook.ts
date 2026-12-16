import type { FastifyInstance } from "fastify";
import { verificarToken } from "./token.ts";

// Lista de permitidos por nome: rota esquecida exige token (401), em vez de ficar aberta.
const ROTAS_PUBLICAS = new Set(["/health"]);

function codigoDoErro(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "TOKEN_INVALIDO";
}

export function registrarAuth(app: FastifyInstance, chave: Uint8Array): void {
  app.decorateRequest("auth", null);

  app.addHook("onRequest", async (request, reply) => {
    if (ROTAS_PUBLICAS.has(request.routeOptions.url ?? "")) return;

    // Só o header Authorization: Bearer. Nunca corpo, query, cookie nem outro header.
    const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
    if (!match) {
      request.log.warn({ motivo: "SEM_TOKEN" }, "autenticação recusada");
      return reply.code(401).send({ error: "unauthorized", requestId: request.id });
    }
    try {
      request.auth = await verificarToken(match[1]!, chave);
    } catch (err) {
      // Mesma resposta para token inválido, expirado ou com claims erradas; o motivo vai só como código.
      request.log.warn({ motivo: codigoDoErro(err) }, "autenticação recusada");
      return reply.code(401).send({ error: "unauthorized", requestId: request.id });
    }
  });
}
