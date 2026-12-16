import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InMemoryTransport, LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { chaveDoSegredo, verificarToken } from "../src/auth/token.ts";
import { lerExemplo, PASTA_FIXTURES } from "./fixtures/receitas.ts";
// @ts-expect-error: server.mjs é JavaScript sem declaração de tipos; os tipos ficam em ServidorMcp abaixo.
import * as servidorSemTipos from "../tools/mcp-receitas/server.mjs";

// Servidor MCP local (tools/mcp-receitas/server.mjs). Sem banco: a API é um fetch falso que grava
// cada chamada. Só dados fictícios (test/fixtures/receita-exemplo-*); nada de paciente na saída.

type Resultado = {
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
};
type Ferramentas = {
  enviarReceitaExemplo(a: { tenant: string; exemplo: number }): Promise<Resultado>;
  consultarReceita(a: { userId: string; prescriptionId: string }): Promise<Resultado>;
};
type ServidorMcp = {
  USUARIOS: Record<string, { userId: string; tenantId: string; role: string }>;
  API_URL_PADRAO: string;
  validarApiUrl(url?: string): string;
  segredoDoCompose(texto: string): string;
  lerConfiguracao(env?: Record<string, string | undefined>): { apiUrl: string; segredo: string };
  criarFerramentas(c: { apiUrl: string; segredo: string; fetch?: typeof fetch }): Ferramentas;
  criarServidor(c: { apiUrl: string; segredo: string; fetch?: typeof fetch }): {
    connect(t: InMemoryTransport): Promise<void>;
    close(): Promise<void>;
  };
};
const mcp = servidorSemTipos as ServidorMcp;

// Segredo de teste com o prefixo de desenvolvimento e mais de 32 bytes.
const SEGREDO = "dev-only-segredo-de-teste-do-mcp-0123456789abcdef";
const API = "http://localhost:3999";

type Chamada = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: string | undefined;
};

function apiFalsa(status: number, corpo: unknown): { fetch: typeof fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const falso = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    chamadas.push({
      url: String(url),
      method: String(init?.method),
      headers: { ...(init?.headers as Record<string, string>) },
      body: init?.body === undefined ? undefined : String(init.body),
      redirect: init?.redirect,
    });
    const texto = typeof corpo === "string" ? corpo : JSON.stringify(corpo);
    return new Response(texto, { status, headers: { "content-type": "application/json" } });
  };
  return { fetch: falso as typeof fetch, chamadas };
}

function ferramentas(f: typeof fetch): Ferramentas {
  return mcp.criarFerramentas({ apiUrl: API, segredo: SEGREDO, fetch: f });
}

const tokenDe = (c: Chamada): string => c.headers.authorization.replace(/^Bearer /, "");

// Valores fictícios de test/fixtures que nunca podem voltar ao modelo.
const exemplo1 = lerExemplo(1);
const SENSIVEIS = [
  exemplo1.json.patient.name,
  exemplo1.json.patient.cpf,
  exemplo1.json.patient.birthDate,
  exemplo1.json.formulas[0].posology,
  "texto-livre-da-api",
];

describe("respostas do MCP: só campos permitidos", () => {
  it("consultar devolve só prescriptionId, status e erp, sem nada de extracted nem source", async () => {
    const api = apiFalsa(200, {
      id: "rx-123",
      status: "APPROVED",
      source: { text: exemplo1.txt, filename: "texto-livre-da-api.pdf" },
      extracted: exemplo1.json,
      tenantId: "tenant-a",
      erp: { name: "mock", status: "DELIVERED", attempts: 1, lastError: "texto-livre-da-api" },
    });
    const r = await ferramentas(api.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-123" });

    const esperado = { prescriptionId: "rx-123", status: "APPROVED", erp: { name: "mock", status: "DELIVERED", attempts: 1 } };
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toStrictEqual(esperado);
    expect(r.content).toHaveLength(1);
    expect(JSON.parse(r.content[0].text)).toStrictEqual(esperado);
    const serializado = JSON.stringify(r);
    for (const s of [...SENSIVEIS, exemplo1.txt]) expect(serializado.includes(s)).toBe(false);
  });

  it("enviar devolve só prescriptionId e status quando a API ecoa a receita extraída", async () => {
    const api = apiFalsa(201, { id: "rx-novo", status: "PENDING_REVIEW", extracted: exemplo1.json, source: "texto" });
    const r = await ferramentas(api.fetch).enviarReceitaExemplo({ tenant: "tenant-a", exemplo: 1 });

    expect(r.structuredContent).toStrictEqual({ prescriptionId: "rx-novo", status: "PENDING_REVIEW" });
    expect(JSON.parse(r.content[0].text)).toStrictEqual({ prescriptionId: "rx-novo", status: "PENDING_REVIEW" });
    for (const s of SENSIVEIS) expect(JSON.stringify(r).includes(s)).toBe(false);
  });
});

describe("id e status devolvidos ao modelo: só formato de código", () => {
  it("um id ou status com texto livre é descartado, e os de formato de código passam", async () => {
    const livre = apiFalsa(200, {
      id: `rx ${exemplo1.json.patient.name}`,
      status: `Aprovada para ${exemplo1.json.patient.cpf}`,
    });
    const r = await ferramentas(livre.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });
    expect(r.structuredContent).toStrictEqual({});
    for (const s of SENSIVEIS) expect(JSON.stringify(r).includes(s)).toBe(false);

    // Controle: UUID e status em maiúsculas passam.
    const id = "3f2c9a4e-1b7d-4c2e-9f0a-123456789abc";
    const codigo = apiFalsa(200, { id, status: "PENDING_REVIEW" });
    const ok = await ferramentas(codigo.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: id });
    expect(ok.structuredContent).toStrictEqual({ prescriptionId: id, status: "PENDING_REVIEW" });
  });
});

describe("status do ERP devolvido ao modelo: só formato de código", () => {
  it("nome, status ou tentativas do ERP com texto livre são descartados, e os de formato de código passam", async () => {
    const livre = apiFalsa(200, {
      id: "rx-1",
      status: "APPROVED",
      erp: { name: `erp de ${exemplo1.json.patient.name}`, status: `falhou para ${exemplo1.json.patient.cpf}`, attempts: "3 vezes" },
    });
    const r = await ferramentas(livre.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });
    expect(r.structuredContent).toStrictEqual({ prescriptionId: "rx-1", status: "APPROVED", erp: {} });
    for (const s of SENSIVEIS) expect(JSON.stringify(r).includes(s)).toBe(false);

    // Controle: nome, status e tentativas reais do erp-alpha passam.
    const real = apiFalsa(200, { id: "rx-1", status: "APPROVED", erp: { name: "erp-alpha", status: "SENT", attempts: 1 } });
    const ok = await ferramentas(real.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });
    expect(ok.structuredContent).toStrictEqual({
      prescriptionId: "rx-1",
      status: "APPROVED",
      erp: { name: "erp-alpha", status: "SENT", attempts: 1 },
    });
  });
});

describe("erros HTTP do MCP: só httpStatus, código e requestId", () => {
  it.each([403, 404, 409])("HTTP %i vira isError com só httpStatus, error e requestId", async (status) => {
    const api = apiFalsa(status, {
      error: "codigo_de_erro",
      requestId: "req-abc.1",
      detail: `Key (cpf)=(${exemplo1.json.patient.cpf}) already exists`,
      message: `Receita de ${exemplo1.json.patient.name}: texto-livre-da-api`,
    });
    const r = await ferramentas(api.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });

    const esperado = { httpStatus: status, error: "codigo_de_erro", requestId: "req-abc.1" };
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual(esperado);
    expect(JSON.parse(r.content[0].text)).toStrictEqual(esperado);
    for (const s of SENSIVEIS) expect(JSON.stringify(r).includes(s)).toBe(false);
  });

  it("um error que não é código simples [a-z_] é descartado, e o código simples passa", async () => {
    const livre = apiFalsa(403, { error: `Paciente ${exemplo1.json.patient.name} sem permissão`, requestId: "req-2" });
    const r = await ferramentas(livre.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual({ httpStatus: 403, requestId: "req-2" });
    expect(JSON.stringify(r).includes(exemplo1.json.patient.name)).toBe(false);

    // Controle: o mesmo erro com código simples passa.
    const codigo = apiFalsa(403, { error: "forbidden", requestId: "req-2" });
    const ok = await ferramentas(codigo.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });
    expect(ok.structuredContent).toStrictEqual({ httpStatus: 403, error: "forbidden", requestId: "req-2" });
  });

  it("status diferente do esperado conta como erro: 200 no envio (que espera 201) não vira sucesso", async () => {
    const api = apiFalsa(200, { id: "rx-x", status: "PENDING_REVIEW" });
    const r = await ferramentas(api.fetch).enviarReceitaExemplo({ tenant: "tenant-a", exemplo: 1 });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual({ httpStatus: 200 });
  });
});

describe("token enviado pelo MCP", () => {
  it("é um JWT HS256 verificável com o segredo e traz o tenant e o papel de USUARIOS", async () => {
    const api = apiFalsa(200, { id: "rx-1", status: "APPROVED" });
    await ferramentas(api.fetch).consultarReceita({ userId: "u-farm-b", prescriptionId: "rx-1" });

    expect(api.chamadas).toHaveLength(1);
    const token = tokenDe(api.chamadas[0]);
    expect(JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString())).toStrictEqual({ alg: "HS256" });
    expect(await verificarToken(token, chaveDoSegredo(SEGREDO))).toStrictEqual({
      userId: "u-farm-b",
      tenantId: "tenant-b",
      role: "pharmacist",
    });
    expect(mcp.USUARIOS["u-farm-b"]).toStrictEqual({ userId: "u-farm-b", tenantId: "tenant-b", role: "pharmacist" });
    // Controle: com outro segredo o mesmo token é recusado.
    await expect(verificarToken(token, chaveDoSegredo("dev-only-outro-segredo-de-teste-0123456789abc"))).rejects.toThrow();
  });

  it.each([
    ["tenant-a", 1, "u-atend-a"],
    ["tenant-b", 2, "u-atend-b"],
  ] as const)("enviar no %s usa o atendente do tenant e manda {text} do exemplo %i", async (tenant, n, atendente) => {
    const api = apiFalsa(201, { id: "rx-novo", status: "PENDING_REVIEW" });
    const r = await ferramentas(api.fetch).enviarReceitaExemplo({ tenant, exemplo: n });

    expect(r.isError).toBeUndefined();
    expect(api.chamadas).toHaveLength(1);
    const c = api.chamadas[0];
    expect(c.url).toBe(`${API}/prescriptions`);
    expect(c.method).toBe("POST");
    expect(c.headers["content-type"]).toBe("application/json");
    const texto = readFileSync(join(PASTA_FIXTURES, `receita-exemplo-${n}.txt`), "utf8");
    expect(JSON.parse(c.body ?? "null")).toStrictEqual({ text: texto });
    const auth = await verificarToken(tokenDe(c), chaveDoSegredo(SEGREDO));
    expect(auth).toStrictEqual({ userId: atendente, tenantId: tenant, role: "attendant" });
  });
});

describe("rotas chamadas pelo MCP", () => {
  it("não oferece nenhuma ferramenta de aprovação: só enviar e consultar", () => {
    expect(Object.keys(ferramentas(apiFalsa(200, {}).fetch)).sort()).toStrictEqual(["consultarReceita", "enviarReceitaExemplo"]);
  });

  it("um ID montado para virar /approve continua sendo só um GET da própria receita", async () => {
    const api = apiFalsa(200, { id: "rx-1", status: "PENDING_REVIEW" });
    await ferramentas(api.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1/approve" });
    expect(api.chamadas).toHaveLength(1);
    expect(api.chamadas[0].method).toBe("GET");
    expect(api.chamadas[0].url).toBe(`${API}/prescriptions/rx-1%2Fapprove`);
    expect(api.chamadas[0].url.endsWith("/approve")).toBe(false);
  });

  it("toda chamada à API recusa redirect, para o token não seguir a outro endereço", async () => {
    const api = apiFalsa(201, { id: "rx-1", status: "PENDING_REVIEW" });
    const f = ferramentas(api.fetch);
    await f.enviarReceitaExemplo({ tenant: "tenant-a", exemplo: 1 });
    await f.consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });

    expect(api.chamadas.map((c) => c.redirect)).toStrictEqual(["error", "error"]);
  });

  it("consultarReceita faz GET /prescriptions/<id codificado>", async () => {
    const api = apiFalsa(200, { id: "rx 1?a=b", status: "PENDING_REVIEW" });
    await ferramentas(api.fetch).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx 1?a=b" });

    expect(api.chamadas).toHaveLength(1);
    expect(api.chamadas[0].url).toBe(`${API}/prescriptions/rx%201%3Fa%3Db`);
    expect(api.chamadas[0].method).toBe("GET");
    expect(api.chamadas[0].body).toBeUndefined();
  });
});

describe("falhas antes da API e de rede", () => {
  it("userId desconhecido vira isError sem chamar a API; o conhecido chama", async () => {
    const api = apiFalsa(200, { id: "rx-1", status: "APPROVED" });
    const f = ferramentas(api.fetch);
    for (const r of [
      await f.consultarReceita({ userId: "u-intruso", prescriptionId: "rx-1" }),
      await f.consultarReceita({ userId: "u-farm-c", prescriptionId: "rx-1" }),
    ]) {
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toStrictEqual({ error: "usuário desconhecido" });
    }
    expect(api.chamadas).toHaveLength(0);

    // Controle: usuário do seed chega na API.
    await f.consultarReceita({ userId: "u-atend-a", prescriptionId: "rx-1" });
    expect(api.chamadas).toHaveLength(1);
  });

  it.each(["__proto__", "constructor", "toString"])(
    "userId com nome de propriedade herdada (%s) também é usuário desconhecido",
    async (userId) => {
      const api = apiFalsa(200, { id: "rx-1", status: "APPROVED" });
      const r = await ferramentas(api.fetch).consultarReceita({ userId, prescriptionId: "rx-1" });
      expect(api.chamadas).toHaveLength(0);
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toStrictEqual({ error: "usuário desconhecido" });
    },
  );

  it("tenant desconhecido vira isError sem chamar a API; o conhecido chama", async () => {
    const api = apiFalsa(201, { id: "rx-1", status: "PENDING_REVIEW" });
    const f = ferramentas(api.fetch);
    const r = await f.enviarReceitaExemplo({ tenant: "tenant-z", exemplo: 1 });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual({ error: "tenant desconhecido" });
    expect(api.chamadas).toHaveLength(0);

    await f.enviarReceitaExemplo({ tenant: "tenant-b", exemplo: 1 });
    expect(api.chamadas).toHaveLength(1);
  });

  it("falha de rede vira só a mensagem fixa, sem o texto do erro", async () => {
    const quebrado = (async () => {
      throw new Error(`ECONNREFUSED ${exemplo1.json.patient.name} ${exemplo1.json.patient.cpf} texto-livre-da-api`);
    }) as unknown as typeof fetch;
    const r = await ferramentas(quebrado).consultarReceita({ userId: "u-farm-a", prescriptionId: "rx-1" });

    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual({ error: `a API não respondeu em ${API}. Ela está no ar?` });
    for (const s of [...SENSIVEIS, "ECONNREFUSED"]) expect(JSON.stringify(r).includes(s)).toBe(false);
  });
});

describe("configuração do MCP", () => {
  it("validarApiUrl aceita só http em localhost, 127.0.0.1 e [::1], na porta 3000", () => {
    expect(mcp.validarApiUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(mcp.validarApiUrl("http://127.0.0.1:3000/x")).toBe("http://127.0.0.1:3000");
    expect(mcp.validarApiUrl("http://[::1]:3000")).toBe("http://[::1]:3000");
    expect(mcp.validarApiUrl()).toBe(mcp.API_URL_PADRAO);

    for (const ruim of [
      "http://exemplo.com",
      "http://localhost.exemplo.com",
      "http://localhost@exemplo.com",
      "http://10.0.0.1:3000",
      "http://0.0.0.0:3000",
      "ftp://localhost",
      "file:///etc/passwd",
      "http://localhost:9999",
      "http://localhost",
      "http://127.0.0.1:30000",
      "https://localhost:3000",
      "https://[::1]:8443",
    ]) {
      expect(() => mcp.validarApiUrl(ruim), ruim).toThrow("API_URL precisa apontar para localhost:3000");
    }
    for (const invalida of ["", "localhost:3000", "nao é url"]) {
      expect(() => mcp.validarApiUrl(invalida), invalida).toThrow(/API_URL/);
    }
  });

  it("segredoDoCompose extrai o segredo dev-only- e recusa outro sem citar o valor", () => {
    const yaml = (v: string): string => `services:\n  api:\n    environment:\n      JWT_SECRET: ${v}\n      NODE_ENV: development\n`;
    expect(mcp.segredoDoCompose(yaml(SEGREDO))).toBe(SEGREDO);
    expect(mcp.segredoDoCompose(yaml(`"${SEGREDO}"`))).toBe(SEGREDO);

    const forte = "segredo-de-producao-que-nao-pode-vazar-0123456789";
    let mensagem = "";
    try {
      mcp.segredoDoCompose(yaml(forte));
    } catch (err) {
      mensagem = (err as Error).message;
    }
    expect(mensagem).toMatch(/não é de desenvolvimento/);
    expect(mensagem.includes(forte)).toBe(false);

    expect(() => mcp.segredoDoCompose("services:\n  api: {}\n")).toThrow("JWT_SECRET não encontrado");
  });

  // A imagem Docker não leva o docker-compose.yml (nem o segredo dev): no contêiner este caso é pulado.
  it.skipIf(!existsSync(join(import.meta.dirname, "..", "docker-compose.yml")))("lerConfiguracao({}) com o docker-compose.yml real usa http://localhost:3000 e segredo dev-only-", () => {
    const c = mcp.lerConfiguracao({});
    expect(c.apiUrl).toBe("http://localhost:3000");
    expect(c.segredo.startsWith("dev-only-")).toBe(true);
    expect(() => mcp.lerConfiguracao({ API_URL: "http://exemplo.com" })).toThrow("API_URL precisa apontar para localhost:3000");
    expect(() => mcp.lerConfiguracao({ API_URL: "http://localhost:9999" })).toThrow("API_URL precisa apontar para localhost:3000");
  });
});

describe("servidor MCP registra as ferramentas", () => {
  // Sem @modelcontextprotocol/client instalado: fala JSON-RPC cru pelo InMemoryTransport do SDK.
  async function conectar(f: typeof fetch) {
    const servidor = mcp.criarServidor({ apiUrl: API, segredo: SEGREDO, fetch: f });
    const [cliente, lado] = InMemoryTransport.createLinkedPair();
    const pendentes = new Map<number, (m: any) => void>();
    cliente.onmessage = (m: any) => {
      if (typeof m.id === "number") pendentes.get(m.id)?.(m);
    };
    await servidor.connect(lado);
    await cliente.start();
    let proximo = 1;
    const pedir = (method: string, params: unknown = {}): Promise<any> => {
      const id = proximo++;
      const resposta = new Promise<any>((ok) => pendentes.set(id, ok));
      void cliente.send({ jsonrpc: "2.0", id, method, params } as any);
      return resposta;
    };
    const init = await pedir("initialize", {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "teste", version: "0.0.0" },
    });
    expect(init.error).toBeUndefined();
    await cliente.send({ jsonrpc: "2.0", method: "notifications/initialized" } as any);
    return { pedir, fechar: () => servidor.close() };
  }

  it("lista exatamente enviar_receita_exemplo e consultar_receita, sem ferramenta de aprovação", async () => {
    const api = apiFalsa(200, {});
    const s = await conectar(api.fetch);
    try {
      const r = await s.pedir("tools/list");
      expect(r.error).toBeUndefined();
      const nomes = r.result.tools.map((t: { name: string }) => t.name).sort();
      expect(nomes).toStrictEqual(["consultar_receita", "enviar_receita_exemplo"]);
    } finally {
      await s.fechar();
    }
  });

  it("chamar aprovar_como pelo protocolo dá erro e não chega à API; consultar_receita chega", async () => {
    const api = apiFalsa(200, { id: "rx-1", status: "PENDING_REVIEW", extracted: exemplo1.json });
    const s = await conectar(api.fetch);
    try {
      const aprovar = await s.pedir("tools/call", {
        name: "aprovar_como",
        arguments: { userId: "u-farm-a", prescriptionId: "rx-1" },
      });
      // O SDK devolve ferramenta inexistente como erro JSON-RPC ou como isError; a API não é chamada.
      expect(aprovar.error !== undefined || aprovar.result?.isError === true).toBe(true);
      expect(api.chamadas).toHaveLength(0);

      // Controle: a ferramenta que existe chega à API, e o retorno não leva o extracted.
      const ok = await s.pedir("tools/call", {
        name: "consultar_receita",
        arguments: { userId: "u-farm-a", prescriptionId: "rx-1" },
      });
      expect(ok.error).toBeUndefined();
      expect(ok.result.structuredContent).toStrictEqual({ prescriptionId: "rx-1", status: "PENDING_REVIEW" });
      expect(api.chamadas).toHaveLength(1);
      expect(api.chamadas[0].url).toBe(`${API}/prescriptions/rx-1`);
      expect(api.chamadas[0].method).toBe("GET");
      expect(JSON.stringify(ok).includes(exemplo1.json.patient.name)).toBe(false);
    } finally {
      await s.fechar();
    }
  });
});
