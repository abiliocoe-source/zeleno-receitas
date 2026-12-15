// tools/guards/core.mjs: as regras das travas, iguais para os dois agentes
const ENV_FILE = /(^|[\\/"'\s])\.env(?!\.example)(\.[\w-]+)?($|["'\s])/;
const DANGEROUS = /rm\s+-rf\s|docker\s+compose\s+down\b.*\s(-v|--volumes)\b|docker\s+volume\s+rm\b|git\s+push\b.*(--force|\s-f\b)|git\s+reset\s+--hard|drop\s+(table|database|schema)\b/i;
const APPROVED = /\bAPPROVED\b/;
const APPROVED_ALLOWED = /approve|status\.ts|(^|[\\/])test[\\/]|db[\\/]migrations|tools[\\/]guards|scripts[\\/]demo|\.md$/i;
const PII_LOG = /\b(console\.log|log(ger)?\.(info|warn|error|debug))\s*\([^)]*\b(body|cpf|patient|birthDate|extracted)\b/i;

const allow = () => ({ ok: true });
const deny = (reason) => ({ ok: false, reason });

export function checkFileRead(path) {
  if (ENV_FILE.test(path)) return deny('Agentes não leem .env (REGRAS INDISPENSAVEIS: Não leia, edite ou rode de jeito nenhum). Os valores de desenvolvimento estão no docker-compose.yml.');
  return allow();
}

export function checkFileWrite(path, text) {
  if (ENV_FILE.test(path)) return deny('Agentes não editam .env (REGRAS INDISPENSAVEIS: Não leia, edite ou rode de jeito nenhum). Peça para a pessoa fazer isso.');
  if (APPROVED.test(text) && !APPROVED_ALLOWED.test(path)) {
    return deny('Só approvePrescription() leva uma receita a APPROVED (REGRAS INDISPENSAVEIS: Aprovações). Importe o status de src/prescriptions/status.ts e chame approvePrescription().');
  }
  if (PII_LOG.test(text)) {
    return deny('Este log pode conter dado de paciente (body, cpf, patient, birthDate ou extracted). Logue só IDs (REGRAS INDISPENSAVEIS: Diretrizes dos Logs).');
  }
  return allow();
}

export function checkCommand(command) {
  if (ENV_FILE.test(command)) return deny('Comandos que tocam no .env estão bloqueados para agentes (REGRAS INDISPENSAVEIS: Não leia, edite ou rode de jeito nenhum).');
  if (DANGEROUS.test(command)) return deny('Comando destrutivo bloqueado (REGRAS INDISPENSAVEIS: Não leia, edite ou rode de jeito nenhum). Se for mesmo necessário, a pessoa roda à mão.');
  return allow();
}

export async function readStdinJson() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.trim() ? JSON.parse(data) : {};
}
