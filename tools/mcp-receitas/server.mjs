#!/usr/bin/env node
// Servidor MCP local (stdio) para exercitar a API em desenvolvimento.
// Uso: node tools/mcp-receitas/server.mjs   (API_URL opcional, padrão http://localhost:3000)
//
// Só desenvolvimento, como a demo: assina tokens com o JWT_SECRET de dev do docker-compose.yml
// para os usuários fictícios de db/seed.sql, e só fala com uma API em localhost.
// Tenant e papel vão apenas dentro do token; a API confere tudo de novo (RLS e papel).
// As respostas trazem só IDs, status e status do ERP: nunca o que a IA extraiu nem o texto da receita.
// stdout é o canal do protocolo: nada de console.log aqui.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { MARCADOR_SEGREDO_DEV } from "../../src/auth/secret.ts";
import { assinarToken, chaveDoSegredo } from "../../src/auth/token.ts";

const RAIZ = join(import.meta.dirname, "..", "..");
export const API_URL_PADRAO = "http://localhost:3000";
const HOSTS_LOCAIS = ["localhost", "127.0.0.1", "[::1]"];
const PORTA_DA_API = "3000";
const TEMPO_MAXIMO_MS = 10_000;
// O que pode voltar ao modelo como id e status: só formatos de código, nunca texto livre da API.
const ID_SEGURO = /^[A-Za-z0-9-]{1,100}$/;
const STATUS_SEGURO = /^[A-Z_]{1,40}$/;

// Os mesmos usuários fictícios de db/seed.sql (e de scripts/demo.ts).
export const USUARIOS = {
  "u-farm-a": { userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" },
  "u-farm-b": { userId: "u-farm-b", tenantId: "tenant-b", role: "pharmacist" },
  "u-atend-a": { userId: "u-atend-a", tenantId: "tenant-a", role: "attendant" },
  "u-atend-b": { userId: "u-atend-b", tenantId: "tenant-b", role: "attendant" },
};
const ATENDENTE_DO_TENANT = { "tenant-a": "u-atend-a", "tenant-b": "u-atend-b" };

class ErroFerramenta extends Error {}

// Só aceita a API do docker-compose nesta máquina (http, porta 3000): os tokens assinados aqui
// não saem para outro host nem para outro serviço local.
export function validarApiUrl(valor = API_URL_PADRAO) {
  let url;
  try {
    url = new URL(valor);
  } catch {
    throw new ErroFerramenta("API_URL inválida");
  }
  if (url.protocol !== "http:" || !HOSTS_LOCAIS.includes(url.hostname) || url.port !== PORTA_DA_API) {
    throw new ErroFerramenta("API_URL precisa apontar para localhost:3000");
  }
  return url.origin;
}

// Lê o JWT_SECRET do docker-compose.yml. Só aceita segredo de desenvolvimento (prefixo "dev-only-").
// A mensagem de erro nunca cita o valor.
export function segredoDoCompose(textoDoCompose) {
  const achado = textoDoCompose.match(/^\s*JWT_SECRET:\s*["']?([^"'\s#]+)["']?\s*$/m);
  if (!achado) throw new ErroFerramenta("JWT_SECRET não encontrado no docker-compose.yml");
  if (!achado[1].startsWith(MARCADOR_SEGREDO_DEV)) {
    throw new ErroFerramenta("o JWT_SECRET do docker-compose.yml não é de desenvolvimento: recusando assinar tokens");
  }
  return achado[1];
}

export function lerConfiguracao(env = process.env) {
  return {
    apiUrl: validarApiUrl(env.API_URL ?? API_URL_PADRAO),
    segredo: segredoDoCompose(readFileSync(join(RAIZ, "docker-compose.yml"), "utf8")),
  };
}

// Do ERP voltam só nome e status em formato de código e tentativas como inteiro; o resto é descartado.
function soErpSeguro(erp) {
  const r = {};
  if (typeof erp.name === "string" && ID_SEGURO.test(erp.name)) r.name = erp.name;
  if (typeof erp.status === "string" && STATUS_SEGURO.test(erp.status)) r.status = erp.status;
  if (Number.isSafeInteger(erp.attempts) && erp.attempts >= 0) r.attempts = erp.attempts;
  return r;
}

// Lista fechada de campos que podem voltar ao modelo. Qualquer outro campo da API é descartado.
function soIdsEStatus(json) {
  const r = {};
  if (typeof json?.id === "string" && ID_SEGURO.test(json.id)) r.prescriptionId = json.id;
  if (typeof json?.status === "string" && STATUS_SEGURO.test(json.status)) r.status = json.status;
  if (json && "erp" in json) {
    r.erp =
      json.erp === null || typeof json.erp !== "object"
        ? null
        : soErpSeguro(json.erp);
  }
  return r;
}

function soCodigosDeErro(codigo, json) {
  const r = { httpStatus: codigo };
  if (typeof json?.error === "string" && /^[a-z_]{1,40}$/.test(json.error)) r.error = json.error;
  if (typeof json?.requestId === "string" && /^[\w.:-]{1,100}$/.test(json.requestId)) r.requestId = json.requestId;
  return r;
}

function resultado(dados, isError = false) {
  return { content: [{ type: "text", text: JSON.stringify(dados) }], structuredContent: dados, ...(isError ? { isError } : {}) };
}

export function criarFerramentas({ apiUrl, segredo, fetch: buscar = globalThis.fetch }) {
  const chave = chaveDoSegredo(segredo);

  function usuario(userId) {
    if (!Object.hasOwn(USUARIOS, userId)) throw new ErroFerramenta("usuário desconhecido");
    return USUARIOS[userId];
  }

  async function chamar(quem, metodo, caminho, envio) {
    let r;
    try {
      r = await buscar(apiUrl + caminho, {
        method: metodo,
        headers: {
          authorization: `Bearer ${await assinarToken(quem, chave)}`,
          ...(envio ? { "content-type": "application/json" } : {}),
        },
        ...(envio ? { body: JSON.stringify(envio) } : {}),
        signal: AbortSignal.timeout(TEMPO_MAXIMO_MS),
        // Redirect é recusado: o token assinado aqui nunca segue para outro endereço.
        redirect: "error",
      });
    } catch {
      throw new ErroFerramenta(`a API não respondeu em ${apiUrl}. Ela está no ar?`);
    }
    const json = await r.json().catch(() => ({}));
    return { codigo: r.status, json };
  }

  function responder({ codigo, json }, esperado) {
    return codigo === esperado ? resultado(soIdsEStatus(json)) : resultado(soCodigosDeErro(codigo, json), true);
  }

  // Erros de rede, de usuário ou inesperados viram só uma mensagem escrita aqui: nada da resposta vaza.
  const protegido = (fn) => async (args) => {
    try {
      return await fn(args);
    } catch (err) {
      return resultado({ error: err instanceof ErroFerramenta ? err.message : "erro inesperado" }, true);
    }
  };

  return {
    enviarReceitaExemplo: protegido(async ({ tenant, exemplo }) => {
      if (!Object.hasOwn(ATENDENTE_DO_TENANT, tenant)) throw new ErroFerramenta("tenant desconhecido");
      const atendente = ATENDENTE_DO_TENANT[tenant];
      if (exemplo !== 1 && exemplo !== 2) throw new ErroFerramenta("exemplo deve ser 1 ou 2");
      const texto = readFileSync(join(RAIZ, "test", "fixtures", `receita-exemplo-${exemplo}.txt`), "utf8");
      return responder(await chamar(usuario(atendente), "POST", "/prescriptions", { text: texto }), 201);
    }),

    consultarReceita: protegido(async ({ userId, prescriptionId }) =>
      responder(await chamar(usuario(userId), "GET", `/prescriptions/${encodeURIComponent(prescriptionId)}`), 200),
    ),
  };
}

export function criarServidor(configuracao) {
  const f = criarFerramentas(configuracao);
  const server = new McpServer({ name: "mcp-receitas", version: "1.0.0" }, { capabilities: { tools: {} } });
  const usuarioId = z.enum(Object.keys(USUARIOS)).describe("Usuário fictício do seed que faz a chamada");
  const prescriptionId = z.string().min(1).max(100).describe("ID da receita");

  server.registerTool(
    "enviar_receita_exemplo",
    {
      title: "Enviar receita de exemplo",
      description:
        "Envia a receita de exemplo 1 ou 2 como atendente do tenant. Devolve só o ID e o status (PENDING_REVIEW).",
      inputSchema: z.object({
        tenant: z.enum(Object.keys(ATENDENTE_DO_TENANT)).describe("Farmácia que recebe a receita"),
        exemplo: z.number().int().min(1).max(2).describe("Receita de exemplo: 1 ou 2"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    f.enviarReceitaExemplo,
  );

  // De propósito, não há ferramenta de aprovação: a IA nunca aprova (AGENTS.md).
  // Quem aprova é uma pessoa, pelo npm run demo ou com o token do farmacêutico.
  server.registerTool(
    "consultar_receita",
    {
      title: "Consultar receita",
      description: "Consulta a receita com o token do usuário. Devolve só o ID, o status e o status do ERP.",
      inputSchema: z.object({ userId: usuarioId, prescriptionId }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    f.consultarReceita,
  );

  return server;
}

if (import.meta.main) {
  let configuracao;
  try {
    configuracao = lerConfiguracao();
  } catch (err) {
    console.error(`mcp-receitas: ${err instanceof ErroFerramenta ? err.message : "falha ao ler a configuração"}`);
    process.exit(2);
  }
  serveStdio(() => criarServidor(configuracao), {
    onerror: () => console.error("mcp-receitas: erro no transporte stdio"),
  });
}
