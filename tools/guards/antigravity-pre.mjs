// tools/guards/antigravity-pre.mjs: roda antes de cada ação do Antigravity
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkCommand, checkFileRead, checkFileWrite } from './core.mjs';

// Depuração: uma linha de JSON por etapa em %TEMP%\zeleno-hook.log.
// O log nunca pode derrubar a trava, por isso o try/catch vazio.
const LOG = join(process.env.TEMP ?? tmpdir(), 'zeleno-hook.log');
function log(etapa, dados = {}) {
  try {
    appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), pid: process.pid, etapa, ...dados }) + '\n');
  } catch {}
}

function responder(saida) {
  log('saida', { saida });
  console.log(JSON.stringify(saida));
}

log('inicio', { cwd: process.cwd(), argv: process.argv });

let entrada;
try {
  let cru = '';
  for await (const chunk of process.stdin) cru += chunk;
  log('stdin', { cru });
  const limpo = cru.replace(/^\uFEFF/, '').trim();
  entrada = limpo ? JSON.parse(limpo) : {};
} catch (err) {
  log('erro', { mensagem: String(err?.message ?? err) });
  responder({ decision: 'deny', reason: 'Trava falhou ao ler a entrada' }); // fail-closed
  process.exit(0);
}

const { toolCall = {} } = entrada ?? {};
const { name = '', args = {} } = toolCall;

let result = { ok: true };
if (name === 'run_command') result = checkCommand(args.CommandLine ?? '');
if (name === 'read_file') result = checkFileRead(JSON.stringify(args));
if (name === 'write_file' || name === 'edit_file') {
  result = checkFileWrite(args.Path ?? '', args.Content ?? args.Replacement ?? '');
}

responder(result.ok ? { decision: 'allow' } : { decision: 'deny', reason: result.reason });
