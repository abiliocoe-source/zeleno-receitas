// tools/guards/claude-stop.mjs: o Claude Code só encerra com typecheck e testes verdes
import { execSync } from 'node:child_process';
import { readStdinJson } from './core.mjs';

const input = await readStdinJson();
if (input.stop_hook_active) process.exit(0); // já voltou uma vez: deixa parar

try {
  execSync('npm run -s typecheck && npm test -s', {
    cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    stdio: 'pipe',
  });
} catch (err) {
  console.error('Typecheck ou testes falharam. Corrija antes de encerrar.\n' + String(err.stdout ?? '').slice(-2000));
  process.exit(2);
}
