import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { PAPEIS, type Auth } from "./tipos.ts";

// Trade-off consciente (decisão 004): o token não é conferido no banco a cada requisição, então um
// usuário removido segue válido até o token expirar. Por isso a validade é curta.
export const VALIDADE_DO_TOKEN = "1h";

const claims = z.object({
  sub: z.string().min(1),
  tenantId: z.string().min(1),
  role: z.enum(PAPEIS),
});

export function chaveDoSegredo(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

// Só HS256 é aceito: recusa alg "none" e troca de algoritmo. exp e sub são obrigatórios.
export async function verificarToken(token: string, chave: Uint8Array): Promise<Auth> {
  const { payload } = await jwtVerify(token, chave, {
    algorithms: ["HS256"],
    requiredClaims: ["exp", "sub"],
  });
  const c = claims.parse(payload);
  return { userId: c.sub, tenantId: c.tenantId, role: c.role };
}

export async function assinarToken(
  auth: Auth,
  chave: Uint8Array,
  validade: string | number = VALIDADE_DO_TOKEN,
): Promise<string> {
  return new SignJWT({ tenantId: auth.tenantId, role: auth.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(auth.userId)
    .setIssuedAt()
    .setExpirationTime(validade)
    .sign(chave);
}
