import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyReply } from "fastify";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { withTenant } from "../db/withTenant.ts";
import { ErroDeNegocio } from "../erros.ts";
import { approvePrescription, exigirFarmaceutico } from "./approve.ts";
import { TextoNaoReconhecido, type PrescriptionExtractor } from "./extractor.ts";
import { ExtractedPrescription } from "./schema.ts";

export const LIMITE_PDF_BYTES = 5 * 1024 * 1024;
export const LIMITE_TEXTO = 20_000;
export const LIMITE_PAGINAS = 20;

// Corpo JSON estrito: só { text }. Qualquer campo a mais (inclusive "status") é recusado.
const CorpoJson = z.strictObject({ text: z.string().min(1).max(LIMITE_TEXTO) });
const IdDaReceita = z.uuid();

function naoEncontrada(requestId: string, reply: FastifyReply) {
  // Mesma resposta de rota inexistente: não revela se o ID existe em outro tenant.
  return reply.code(404).send({ error: "not_found", requestId });
}

async function textoDoPdf(buffer: Buffer): Promise<string> {
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ErroDeNegocio(422, "invalid_file", "O arquivo enviado não é um PDF");
  }
  let paginas: number;
  let texto = "";
  try {
    // verbosity 0: o pdf.js escreve avisos direto no stderr (fora do pino, com trechos do arquivo).
    const pdf = await getDocumentProxy(new Uint8Array(buffer), { verbosity: 0 });
    try {
      paginas = pdf.numPages;
      // Só extrai se o número de páginas couber no limite (PDF enorme não consome CPU à toa).
      if (paginas <= LIMITE_PAGINAS) texto = (await extractText(pdf, { mergePages: true })).text;
    } finally {
      // Libera o documento (worker, páginas e streams) em todo caminho; erro ao liberar não muda a resposta.
      await pdf.loadingTask.destroy().catch(() => {});
    }
  } catch {
    // Não repassa a mensagem da biblioteca (pode citar trechos do arquivo).
    throw new ErroDeNegocio(422, "invalid_file", "Não foi possível ler o PDF");
  }
  if (paginas > LIMITE_PAGINAS) {
    throw new ErroDeNegocio(422, "invalid_file", `O PDF excede o limite de ${LIMITE_PAGINAS} páginas`);
  }
  if (texto.trim() === "") {
    throw new ErroDeNegocio(422, "invalid_file", "O PDF não tem texto legível");
  }
  // Mesmo limite do JSON: o texto do PDF também não vai inteiro para o extrator.
  if (texto.length > LIMITE_TEXTO) {
    throw new ErroDeNegocio(422, "invalid_file", `O texto do PDF excede o limite de ${LIMITE_TEXTO} caracteres`);
  }
  return texto;
}

export function registrarRotasDeReceitas(app: FastifyInstance, extractor: PrescriptionExtractor): void {
  // Registrado em um contexto filho: herda os hooks de auth/log e o tratador de erros do pai.
  app.register(async (rotas) => {
    await rotas.register(multipart, { limits: { fileSize: LIMITE_PDF_BYTES, files: 1, fields: 0, parts: 2 } });

    rotas.post("/prescriptions", async (request, reply) => {
      const auth = request.auth!; // o hook de auth já recusou quem não tem token válido

      let texto: string;
      let source: "text" | "pdf";
      if (request.isMultipart()) {
        const arquivo = await request.file();
        if (!arquivo || arquivo.fieldname !== "file") {
          throw new ErroDeNegocio(422, "invalid_file", "Envie o PDF no campo 'file'");
        }
        let conteudo: Buffer;
        try {
          conteudo = await arquivo.toBuffer();
        } catch (err) {
          if ((err as { code?: unknown }).code === "FST_REQ_FILE_TOO_LARGE") {
            throw new ErroDeNegocio(422, "invalid_file", "O PDF excede o limite de 5 MB");
          }
          throw err;
        }
        texto = await textoDoPdf(conteudo);
        source = "pdf";
      } else {
        const corpo = CorpoJson.safeParse(request.body);
        if (!corpo.success) {
          throw new ErroDeNegocio(
            422,
            "invalid_body",
            "Envie um JSON com apenas o campo 'text' (texto da receita)",
            camposInvalidos(corpo.error),
          );
        }
        texto = corpo.data.text;
        source = "text";
      }

      let extraido: unknown;
      try {
        extraido = await extractor.extract(texto);
      } catch (err) {
        if (err instanceof TextoNaoReconhecido) {
          throw new ErroDeNegocio(422, "unrecognized_prescription", "Receita não reconhecida pelo extrator");
        }
        throw err;
      }

      // Nada que vem da IA é confiável até passar pelo schema (que recusa campo "status").
      const validado = ExtractedPrescription.safeParse(extraido);
      if (!validado.success) {
        throw new ErroDeNegocio(
          422,
          "invalid_extraction",
          "Os dados extraídos não passaram na validação",
          camposInvalidos(validado.error),
        );
      }

      // Status: o padrão do banco (PENDING_REVIEW). A coluna não é enviada no INSERT.
      const criada = await withTenant(app.db, auth.tenantId, async (client) => {
        const r = await client.query<{ id: string; status: string }>(
          "INSERT INTO prescriptions (tenant_id, source, extracted) VALUES ($1, $2, $3) RETURNING id, status",
          [auth.tenantId, source, JSON.stringify(validado.data)],
        );
        const linha = r.rows[0]!;
        await client.query(
          "INSERT INTO audit_log (tenant_id, prescription_id, actor_id, action) VALUES ($1, $2, $3, $4)",
          [auth.tenantId, linha.id, auth.userId, "PRESCRIPTION_CREATED"],
        );
        return linha;
      });

      return reply.code(201).send({ id: criada.id, status: criada.status, extracted: validado.data });
    });

    rotas.get("/prescriptions/:id", async (request, reply) => {
      const auth = request.auth!;
      const id = IdDaReceita.safeParse((request.params as { id?: unknown }).id);
      if (!id.success) return naoEncontrada(request.id, reply); // evita o erro 22P02 do Postgres

      const achada = await withTenant(app.db, auth.tenantId, async (client) => {
        const r = await client.query<{
          id: string;
          status: string;
          source: string;
          extracted: unknown;
          erp: string;
          entrega: string | null;
          attempts: number | null;
        }>(
          `SELECT p.id, p.status, p.source, p.extracted, t.erp, o.status AS entrega, o.attempts
           FROM prescriptions p
           JOIN tenants t ON t.id = p.tenant_id
           LEFT JOIN erp_outbox o ON o.prescription_id = p.id AND o.event_type = 'prescription.approved'
           WHERE p.id = $1`,
          [id.data],
        );
        return r.rows[0];
      });
      if (!achada) return naoEncontrada(request.id, reply); // outro tenant: a RLS esconde a linha

      // Sem evento na outbox não há entrega a mostrar. O banco grava DELIVERED; a API mostra SENT.
      const erp =
        achada.entrega === null
          ? null
          : { name: achada.erp, status: achada.entrega === "DELIVERED" ? "SENT" : achada.entrega, attempts: achada.attempts };

      return { id: achada.id, status: achada.status, source: achada.source, extracted: achada.extracted, erp };
    });

    rotas.post(
      "/prescriptions/:id/approve",
      {
        // onRequest: depois da auth (401) e antes do parse do corpo, para o 403 vir antes de qualquer 4xx.
        onRequest: async (request) => exigirFarmaceutico(request.auth!.role),
      },
      async (request, reply) => {
        const auth = request.auth!;
        const id = IdDaReceita.safeParse((request.params as { id?: unknown }).id);
        if (!id.success) return naoEncontrada(request.id, reply);

        const resultado = await approvePrescription(app.db, auth, id.data);
        if (resultado.kind === "not_found") return naoEncontrada(request.id, reply);
        if (resultado.kind === "conflict") return reply.code(409).send({ error: "conflict", requestId: request.id });

        // Só chega aqui depois do COMMIT. requestId já vem do logger da requisição.
        request.log.info(
          { tenantId: auth.tenantId, userId: auth.userId, prescriptionId: resultado.id },
          "receita aprovada",
        );
        return { id: resultado.id, status: resultado.status };
      },
    );
  });
}

// Nomes que podem aparecer na resposta: os do schema e "status" (recusado de propósito, e dizê-lo é
// a mensagem clara). Qualquer outro nome de chave vem do cliente ou da IA e pode ser texto livre.
const NOMES_CONHECIDOS = new Set([
  "status", "text", "prescriber", "patient", "issuedAt", "formulas", "pharmacistNotes", "crm", "rqe",
  "specialty", "name", "cpf", "birthDate", "route", "quantity", "components", "posology", "amount",
  "qsp", "value", "unit", "uf", "number",
]);
const CAMPO_DESCONHECIDO = "(campo desconhecido)";

// Só CAMINHOS do schema, nunca valores enviados nem nomes de chave inventados.
function camposInvalidos(erro: z.ZodError): string[] {
  const caminhos = erro.issues.flatMap((i) => {
    const base = i.path.map(String).join(".");
    if (i.code === "unrecognized_keys") {
      return i.keys.map((k) => {
        const nome = NOMES_CONHECIDOS.has(k) ? k : CAMPO_DESCONHECIDO;
        return base ? `${base}.${nome}` : nome;
      });
    }
    return [base === "" ? "(corpo)" : base];
  });
  return [...new Set(caminhos)];
}
