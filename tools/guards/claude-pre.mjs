// tools/guards/claude-pre.mjs: roda antes de cada ação do Claude Code
import { readStdinJson, checkCommand, checkFileRead, checkFileWrite } from './core.mjs';

const { tool_name: tool, tool_input: args = {} } = await readStdinJson();

let result = { ok: true };
if (tool === 'Bash') result = checkCommand(args.command ?? '');
if (tool === 'Read') result = checkFileRead(args.file_path ?? '');
if (tool === 'Write' || tool === 'Edit') {
  result = checkFileWrite(args.file_path ?? '', args.content ?? args.new_string ?? '');
}

if (!result.ok) {
  console.error(result.reason); // o Claude lê este motivo e corrige o rumo
  process.exit(2);              // código 2 = bloquear a ação
}
