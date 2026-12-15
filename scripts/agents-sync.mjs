import { cpSync, existsSync, rmSync } from 'node:fs';

// Sem a origem, não apaga o destino.
if (!existsSync('.agents/skills')) {
  console.error('erro: .agents/skills não existe; nada foi alterado');
  process.exit(1);
}

rmSync('.claude/skills', { recursive: true, force: true });
cpSync('.agents/skills', '.claude/skills', { recursive: true });
console.log('skills sincronizadas: .agents/skills -> .claude/skills');