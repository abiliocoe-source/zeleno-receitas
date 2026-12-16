// Segredos de desenvolvimento começam com este marcador. Fora de NODE_ENV=development, recusa.
export const MARCADOR_SEGREDO_DEV = "dev-only-";
export const TAMANHO_MINIMO_SEGREDO = 32; // bytes; mínimo razoável para HS256

export function validarJwtSecret(
  secret: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  if (secret === undefined || secret.trim() === "") {
    throw new Error("JWT_SECRET não definido: recusando subir");
  }
  if (Buffer.byteLength(secret) < TAMANHO_MINIMO_SEGREDO) {
    throw new Error(`JWT_SECRET curto demais (mínimo ${TAMANHO_MINIMO_SEGREDO} bytes): recusando subir`);
  }
  // Falha fechada: só "development" exato aceita o segredo de dev (NODE_ENV ausente conta como não-dev).
  if (secret.startsWith(MARCADOR_SEGREDO_DEV) && nodeEnv !== "development") {
    throw new Error("JWT_SECRET de desenvolvimento fora do ambiente de desenvolvimento: recusando subir");
  }
  return secret;
}
