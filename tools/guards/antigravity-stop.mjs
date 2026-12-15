// tools/guards/antigravity-stop.mjs: "continue" manda o agente seguir trabalhando
import { execSync } from 'node:child_process';
import { readStdinJson } from './core.mjs';

const input = await readStdinJson();
const reply = (decision, reason) => console.log(JSON.stringify(reason ? { decision, reason } : { decision }));

if (input.continuationActive) {
  reply('allow'); // já voltou uma vez: deixa parar
} else {
  try {
    execSync('npm run -s typecheck && npm test -s', {
      cwd: input.workspacePaths?.[0] ?? input.cwd ?? process.cwd(),
      stdio: 'pipe',
    });
    reply('allow');
  } catch (err) {
    reply('continue', 'Typecheck ou testes falharam. Corrija antes de encerrar.\n' + String(err.stdout ?? '').slice(-1500));
  }
}
