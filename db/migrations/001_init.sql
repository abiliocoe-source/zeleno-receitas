-- 001: tabelas base, RLS e função tenant_ids().
-- Decisão 001: um schema, isolamento por Row Level Security.
-- Roda como zeleno_admin. zeleno_app (sem superuser, sem BYPASSRLS) só recebe os grants abaixo.

CREATE TABLE tenants (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  erp        text NOT NULL,  -- sem CHECK: ERP novo = adaptador + registry, não migration
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id        text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants (id),
  role      text NOT NULL CHECK (role IN ('pharmacist', 'attendant')),
  -- alvo dos FKs compostos: filhos só apontam para linha do MESMO tenant (FK ignora RLS)
  UNIQUE (tenant_id, id)
);

CREATE TABLE prescriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   text NOT NULL REFERENCES tenants (id),
  status      text NOT NULL DEFAULT 'PENDING_REVIEW'
              CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  source      text NOT NULL CHECK (source IN ('pdf', 'text')),
  extracted   jsonb,  -- dado de paciente: nunca em log
  approved_by text,
  approved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  -- composto: o aprovador é usuário do mesmo tenant (com approved_by NULL não é checado)
  FOREIGN KEY (tenant_id, approved_by) REFERENCES users (tenant_id, id),
  CONSTRAINT aprovada_tem_autor
    CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE audit_log (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES tenants (id),
  prescription_id uuid NOT NULL,
  actor_id        text NOT NULL,
  action          text NOT NULL,
  at              timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, prescription_id) REFERENCES prescriptions (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id)        REFERENCES users (tenant_id, id)
);

CREATE TABLE erp_outbox (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       text NOT NULL REFERENCES tenants (id),
  prescription_id uuid NOT NULL,
  event_type      text NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  -- aprovação repetida não gera segunda entrega ao ERP
  UNIQUE (prescription_id, event_type),
  FOREIGN KEY (tenant_id, prescription_id) REFERENCES prescriptions (tenant_id, id)
);

CREATE INDEX erp_outbox_pronto_idx ON erp_outbox (status, next_attempt_at);
CREATE INDEX prescriptions_tenant_idx ON prescriptions (tenant_id);

-- RLS: ENABLE + FORCE + política por tenant. Sem app.tenant_id, current_setting dá NULL e nada casa.
ALTER TABLE tenants       ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants       FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING      (id = current_setting('app.tenant_id', true))
  WITH CHECK (id = current_setting('app.tenant_id', true));

ALTER TABLE users         ENABLE ROW LEVEL SECURITY;
ALTER TABLE users         FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescriptions FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON prescriptions
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE audit_log     ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log     FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_log
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE erp_outbox    ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp_outbox    FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON erp_outbox
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- Grants mínimos: sem DELETE. tenants e users são só leitura para a API (role e erp não mudam por SQL).
-- audit_log é só SELECT + INSERT (append-only).
GRANT USAGE ON SCHEMA public TO zeleno_app;
GRANT SELECT ON tenants, users TO zeleno_app;
GRANT SELECT, INSERT, UPDATE ON prescriptions, erp_outbox TO zeleno_app;
GRANT SELECT, INSERT ON audit_log TO zeleno_app;

-- Lista só os IDs dos tenants (o worker usa, depois entra em withTenant para cada um).
-- SECURITY DEFINER roda como zeleno_admin (superuser, ignora RLS); search_path fixo evita sequestro.
CREATE FUNCTION tenant_ids() RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$ SELECT id FROM public.tenants ORDER BY id $$;

REVOKE ALL ON FUNCTION tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_ids() TO zeleno_app;
