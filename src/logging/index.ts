import type { FastifyInstance, FastifyRequest } from "fastify";
import "../auth/tipos.ts";
import { ErroDeNegocio } from "../erros.ts";

type ErroSolto = { name?: unknown; code?: unknown; constraint?: unknown; statusCode?: unknown; validation?: unknown };

// Erro do pg: code SQLSTATE de 5 caracteres e os campos severity/routine que o pg preenche.
export function ehErroDoPostgres(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as ErroSolto & { severity?: unknown; routine?: unknown };
  return typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) && ("severity" in e || "routine" in e);
}

// Lista de permissão: só type, code e constraint. NUNCA detail, where, hint, message nem stack.
export function serializarErro(err: unknown): { type: string; code?: string; constraint?: string } {
  const e = (typeof err === "object" && err !== null ? err : {}) as ErroSolto;
  return {
    type: typeof e.name === "string" ? e.name : "Error",
    code: typeof e.code === "string" ? e.code : undefined,
    constraint: typeof e.constraint === "string" ? e.constraint : undefined,
  };
}

export type OpcoesDeLog = { level?: string; stream?: NodeJS.WritableStream };

// Logger do Fastify (pino). Os serializers são a lista de permissão (IDs, método, rota, status);
// o redact é só rede de segurança caso alguém logue um objeto bruto.
export function opcoesDeLog(opts: OpcoesDeLog = {}) {
  return {
    level: opts.level ?? "info",
    base: null, // sem pid/hostname
    ...(opts.stream ? { stream: opts.stream } : {}),
    serializers: {
      req: (request: FastifyRequest) => ({
        method: request.method,
        route: request.routeOptions?.url, // padrão da rota (/me), nunca a URL crua com query
        requestId: request.id,
        tenantId: request.auth?.tenantId,
        userId: request.auth?.userId,
      }),
      res: (reply: { statusCode: number | string }) => ({ statusCode: reply.statusCode }),
      // O tipo do Fastify exige message/stack no retorno; de propósito NÃO devolvemos nenhum dos dois.
      err: serializarErro as unknown as (e: Error) => { type: string; message: string; stack: string; [k: string]: unknown },
    },
    redact: {
      paths: [
        "req.headers",
        "req.body",
        "res.headers",
        "*.authorization",
        "*.password",
        "err.detail",
        "err.where",
        "err.hint",
        "err.stack",
        "err.message",
      ],
      censor: "[redigido]",
    },
  };
}

type Classificado = { status: number; error: string; message?: string; campos?: string[] };

function classificar(err: unknown): Classificado {
  // Erro de negócio: status, código e mensagem são fixos (definidos no código, nunca do cliente).
  if (err instanceof ErroDeNegocio) {
    return { status: err.status, error: err.code, message: err.message, ...(err.campos ? { campos: err.campos } : {}) };
  }
  const e = (typeof err === "object" && err !== null ? err : {}) as ErroSolto;
  if (ehErroDoPostgres(err)) {
    // 23xxx = violação de integridade (unique, FK, check): conflito. O resto é erro interno.
    return typeof e.code === "string" && e.code.startsWith("23")
      ? { status: 409, error: "conflict" }
      : { status: 500, error: "internal_error" };
  }
  if (e.validation) return { status: 400, error: "invalid_request" };
  if (typeof e.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 500) {
    return { status: e.statusCode, error: "invalid_request" };
  }
  return { status: 500, error: "internal_error" };
}

// Uma linha por requisição, depois da resposta: req (método, rota, requestId, tenantId, userId),
// res (statusCode) e tempo. Passa pelos serializers de lista de permissão; nunca corpo nem URL.
export function registrarLogDeRequisicao(app: FastifyInstance): void {
  app.addHook("onResponse", async (request, reply) => {
    request.log.info({ req: request, res: reply, responseTime: reply.elapsedTime }, "request completed");
  });
}

// Respostas genéricas (nunca err.message) e log só com code/constraint.
export function registrarTratadores(app: FastifyInstance): void {
  app.setErrorHandler((err, request, reply) => {
    const { status, error, message, campos } = classificar(err);
    const log = status >= 500 ? request.log.error.bind(request.log) : request.log.warn.bind(request.log);
    log({ err }, "erro na requisição");
    return reply.code(status).send({
      error,
      ...(message ? { message } : {}),
      ...(campos ? { campos } : {}),
      requestId: request.id,
    });
  });
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: "not_found", requestId: request.id }),
  );
}
