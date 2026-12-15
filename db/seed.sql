-- Idempotente. Roda como zeleno_admin. Só dados fictícios, nenhum dado de paciente.
INSERT INTO tenants (id, name, erp) VALUES
  ('tenant-a', 'Farmácia A', 'erp-alpha'),
  ('tenant-b', 'Farmácia B', 'erp-beta')
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (id, tenant_id, role) VALUES
  ('u-farm-a',  'tenant-a', 'pharmacist'),
  ('u-farm-b',  'tenant-b', 'pharmacist'),
  ('u-atend-a', 'tenant-a', 'attendant'),
  ('u-atend-b', 'tenant-b', 'attendant')
ON CONFLICT (id) DO NOTHING;
