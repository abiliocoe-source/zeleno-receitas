---
trigger: glob
globs: "db/**, src/db/**"
description: Regras de banco e RLS
---

# Banco e RLS
- Toda tabela nova com dados de farmácia: tenant_id NOT NULL, ENABLE e FORCE ROW LEVEL SECURITY
  e política com current_setting('app.tenant_id', true).
- Migration nova é um arquivo novo e numerado. Nunca edite uma migration já commitada.
- O papel zeleno_app nunca ganha SUPERUSER nem BYPASSRLS.
