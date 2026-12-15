import Fastify, { type FastifyInstance } from "fastify";

export function buildApp(): FastifyInstance {
  const app = Fastify({
    // Log só com IDs: sem log automático de request (traria headers, incluindo Authorization).
    disableRequestLogging: true,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    requestIdLogLabel: "requestId",
  });

  app.get("/health", async () => ({ status: "ok" }));

  return app;
}
