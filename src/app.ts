import Fastify, { LogController, type FastifyInstance } from "fastify";
import type pg from "pg";
import { registrarAuth } from "./auth/hook.ts";
import { validarJwtSecret } from "./auth/secret.ts";
import { chaveDoSegredo } from "./auth/token.ts";
import "./auth/tipos.ts";
import { createPool } from "./db/pool.ts";
import { opcoesDeLog, registrarLogDeRequisicao, registrarTratadores } from "./logging/index.ts";
import { MockExtractor, type PrescriptionExtractor } from "./prescriptions/extractor.ts";
import { registrarRotasDeReceitas } from "./prescriptions/routes.ts";

export type OpcoesDoApp = {
  pool?: pg.Pool; // os testes injetam o pool; por padrão nasce de DATABASE_URL (zeleno_app), sem conectar
  jwtSecret?: string; // por padrão vem de JWT_SECRET
  nodeEnv?: string; // por padrão vem de NODE_ENV
  logLevel?: string;
  logStream?: NodeJS.WritableStream; // os testes capturam o log aqui
  extractor?: PrescriptionExtractor; // por padrão um mock com catálogo vazio (não reconhece nada)
};

export function buildApp(opts: OpcoesDoApp = {}): FastifyInstance {
  // Recusa subir com segredo vazio, curto, ou de dev fora do ambiente de dev.
  const segredo = validarJwtSecret(opts.jwtSecret ?? process.env.JWT_SECRET, opts.nodeEnv ?? process.env.NODE_ENV);

  const app = Fastify({
    // JSON da receita: até 20 mil caracteres (no máximo ~80 KB em UTF-8). O padrão do Fastify é 1 MiB.
    bodyLimit: 128 * 1024,
    logger: opcoesDeLog({ level: opts.logLevel ?? process.env.LOG_LEVEL, stream: opts.logStream }),
    // O log embutido de requisição não leva tenant/usuário (sai antes da auth ou sem o req):
    // desligado, e registrarLogDeRequisicao emite a linha única, só com a lista de permissão.
    logController: new LogController({ requestIdLogLabel: "requestId", disableRequestLogging: true }),
  });

  // Pool preguiçoso: /health não depende do banco.
  let pool = opts.pool;
  const criouOPool = opts.pool === undefined;
  app.decorate("db", {
    getter() {
      pool ??= createPool();
      return pool;
    },
  });
  app.addHook("onClose", async () => {
    if (criouOPool && pool) await pool.end();
  });

  registrarTratadores(app);
  registrarLogDeRequisicao(app);
  registrarAuth(app, chaveDoSegredo(segredo)); // antes das rotas

  app.get("/health", async () => ({ status: "ok" }));

  registrarRotasDeReceitas(app, opts.extractor ?? new MockExtractor(new Map()));

  // Só para conferência: devolve exatamente o que está no token verificado.
  app.get("/me", async (request) => {
    const auth = request.auth!;
    return { userId: auth.userId, tenantId: auth.tenantId, role: auth.role };
  });

  return app;
}
