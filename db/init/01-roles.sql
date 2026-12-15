-- Roda uma vez, quando o volume do Postgres é criado, como zeleno_admin (superusuário).
-- Senha abaixo é SÓ de desenvolvimento (o repositório é público).

CREATE ROLE zeleno_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
  PASSWORD 'zeleno_app_dev';

CREATE DATABASE zeleno_test OWNER zeleno_admin;

REVOKE CONNECT ON DATABASE zeleno FROM PUBLIC;
REVOKE CONNECT ON DATABASE zeleno_test FROM PUBLIC;
GRANT CONNECT ON DATABASE zeleno TO zeleno_app;
GRANT CONNECT ON DATABASE zeleno_test TO zeleno_app;
