// tools/guards/antigravity-pre.mjs: roda antes de cada ação do Antigravity
import { checkCommand, checkFileRead, checkFileWrite } from './core.mjs';

function responder(saida) {
  console.log(JSON.stringify(saida));
}

let entrada;
try {
  let cru = '';
  for await (const chunk of process.stdin) cru += chunk;
  const limpo = cru.replace(/^\uFEFF/, '').trim();
  entrada = limpo ? JSON.parse(limpo) : {};
} catch {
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
