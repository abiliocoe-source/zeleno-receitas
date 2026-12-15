// tools/guards/antigravity-pre.mjs: roda antes de cada ação do Antigravity
import { readStdinJson, checkCommand, checkFileRead, checkFileWrite } from './core.mjs';

const { toolCall = {} } = await readStdinJson();
const { name = '', args = {} } = toolCall;

let result = { ok: true };
if (name === 'run_command') result = checkCommand(args.CommandLine ?? '');
if (name === 'read_file') result = checkFileRead(JSON.stringify(args));
if (name === 'write_file' || name === 'edit_file') {
  result = checkFileWrite(args.Path ?? '', args.Content ?? args.Replacement ?? '');
}

console.log(JSON.stringify(result.ok ? { decision: 'allow' } : { decision: 'deny', reason: result.reason }));
