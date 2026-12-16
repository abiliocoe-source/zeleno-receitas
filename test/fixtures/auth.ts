import { SignJWT } from "jose";
import { assinarToken, chaveDoSegredo } from "../../src/auth/token.ts";
import type { Auth } from "../../src/auth/tipos.ts";

// Segredo de teste: sem o prefixo "dev-only-" e com mais de 32 bytes.
export const SEGREDO_TESTE = "segredo-de-teste-com-mais-de-32-bytes-0123456789";
export const OUTRO_SEGREDO = "outro-segredo-de-teste-com-mais-de-32-bytes-9876543210";

export const PAPEL_FARMACEUTICO: Auth = { userId: "u-farm-a", tenantId: "tenant-a", role: "pharmacist" };
export const PAPEL_ATENDENTE_B: Auth = { userId: "u-atend-b", tenantId: "tenant-b", role: "attendant" };

export const chaveTeste = chaveDoSegredo(SEGREDO_TESTE);

export const tokenValido = (auth: Auth = PAPEL_FARMACEUTICO): Promise<string> =>
  assinarToken(auth, chaveTeste);

export const bearer = (token: string): { authorization: string } => ({ authorization: `Bearer ${token}` });

// Monta um JWT HS256 (ou outro alg) com claims à escolha, para forjar tokens inválidos.
export async function tokenForjado(opts: {
  segredo?: string;
  alg?: string;
  sub?: string | null;
  tenantId?: string | null;
  role?: string | null;
  exp?: number | null; // epoch em segundos; null = sem exp
}): Promise<string> {
  const { segredo = SEGREDO_TESTE, alg = "HS256" } = opts;
  const claims: Record<string, unknown> = {};
  if (opts.tenantId !== null) claims.tenantId = opts.tenantId ?? "tenant-a";
  if (opts.role !== null) claims.role = opts.role ?? "pharmacist";
  const jwt = new SignJWT(claims).setProtectedHeader({ alg }).setIssuedAt();
  if (opts.sub !== null) jwt.setSubject(opts.sub ?? "u-farm-a");
  if (opts.exp !== null) jwt.setExpirationTime(opts.exp ?? Math.floor(Date.now() / 1000) + 3600);
  return jwt.sign(chaveDoSegredo(segredo));
}

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");

// Token com alg "none" (sem assinatura), com claims que seriam válidas.
export function tokenAlgNone(): string {
  const agora = Math.floor(Date.now() / 1000);
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({
    sub: "u-farm-a",
    tenantId: "tenant-a",
    role: "pharmacist",
    iat: agora,
    exp: agora + 3600,
  })}.`;
}
