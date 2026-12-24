-- Integridade e isolamento entre negócios.
--
-- Escrita à mão: nada disto cabe no schema.prisma. Explicação em docs/DATA_MODEL.md.

-- ─────────────────────────── Anti-conflito da agenda ───────────────────────────

-- Permite combinar igualdade (professional_id) com sobreposição de faixa no mesmo índice GiST.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_double_booking
  EXCLUDE USING gist (
    professional_id WITH =,
    tstzrange(blocked_from, blocked_until, '[)') WITH &&
  )
  WHERE (status IN ('pending_confirmation', 'confirmed', 'completed'));

ALTER TABLE appointments
  ADD CONSTRAINT appointments_time_order
    CHECK (blocked_from <= starts_at AND starts_at < ends_at AND ends_at <= blocked_until),
  ADD CONSTRAINT appointments_price_not_negative
    CHECK (price_cents >= 0);

-- ─────────────────────────────── Valores válidos ───────────────────────────────

ALTER TABLE business_hours
  ADD CONSTRAINT business_hours_valid_interval
    CHECK (weekday BETWEEN 0 AND 6 AND start_minute >= 0 AND start_minute < end_minute AND end_minute <= 1440);

ALTER TABLE professional_shifts
  ADD CONSTRAINT professional_shifts_valid_interval
    CHECK (weekday BETWEEN 0 AND 6 AND start_minute >= 0 AND start_minute < end_minute AND end_minute <= 1440);

ALTER TABLE professional_breaks
  ADD CONSTRAINT professional_breaks_valid_interval
    CHECK (weekday BETWEEN 0 AND 6 AND start_minute >= 0 AND start_minute < end_minute AND end_minute <= 1440);

ALTER TABLE time_blocks
  ADD CONSTRAINT time_blocks_time_order CHECK (starts_at < ends_at);

ALTER TABLE services
  ADD CONSTRAINT services_valid_duration CHECK (duration_minutes BETWEEN 1 AND 1440),
  ADD CONSTRAINT services_price_not_negative CHECK (price_cents >= 0),
  ADD CONSTRAINT services_buffers_not_negative CHECK (buffer_before_minutes >= 0 AND buffer_after_minutes >= 0),
  ADD CONSTRAINT services_valid_advance CHECK (min_advance_minutes >= 0 AND max_advance_days >= 1);

ALTER TABLE tenants
  ADD CONSTRAINT tenants_valid_slug
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 60);

ALTER TABLE tenant_settings
  ADD CONSTRAINT tenant_settings_valid_values CHECK (
    slot_step_minutes BETWEEN 5 AND 240
    AND cancel_min_notice_minutes >= 0
    AND reschedule_min_notice_minutes >= 0
    AND waitlist_offer_minutes >= 1
    AND message_retention_days >= 1
    AND inactive_customer_retention_days >= 1
  );

ALTER TABLE ai_settings
  ADD CONSTRAINT ai_settings_valid_confidence
    CHECK (0 <= clarify_confidence AND clarify_confidence < execute_confidence AND execute_confidence <= 1);

-- E-mail em minúsculas e sem espaço nas pontas: a unicidade passa a valer de verdade.
ALTER TABLE users
  ADD CONSTRAINT users_normalized_email CHECK (email = lower(btrim(email)));

-- Telefone sempre em E.164. Anonimizar apaga nome e telefone juntos.
ALTER TABLE customers
  ADD CONSTRAINT customers_valid_phone CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT customers_identified_or_anonymized CHECK (
    (anonymized_at IS NULL AND phone IS NOT NULL)
    OR (anonymized_at IS NOT NULL AND phone IS NULL AND name IS NULL)
  );

ALTER TABLE phone_verifications
  ADD CONSTRAINT phone_verifications_valid_phone CHECK (phone ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE reminder_rules
  ADD CONSTRAINT reminder_rules_valid_offset CHECK (minutes_before > 0);

ALTER TABLE waitlist_entries
  ADD CONSTRAINT waitlist_entries_time_order CHECK (earliest_at < latest_at);

ALTER TABLE waitlist_offers
  ADD CONSTRAINT waitlist_offers_time_order CHECK (starts_at < ends_at);

-- Mensagem recebida é sempre do cliente; rascunho e envio nunca são.
ALTER TABLE messages
  ADD CONSTRAINT messages_direction_matches_author CHECK (
    (direction = 'inbound') = (author_type = 'customer')
    AND (direction = 'inbound') = (status = 'received')
  );

-- ─────────────────────────────── Índices parciais ───────────────────────────────

-- Duas mensagens simultâneas do mesmo cliente não podem abrir duas conversas.
CREATE UNIQUE INDEX conversations_one_open_per_customer
  ON conversations (tenant_id, channel_id, customer_id)
  WHERE status <> 'closed';

-- Quem está na lista de espera responde a uma oferta por vez.
CREATE UNIQUE INDEX waitlist_offers_one_pending_per_entry
  ON waitlist_offers (tenant_id, entry_id)
  WHERE status = 'pending';

-- O despacho do outbox só varre o que falta enviar.
CREATE INDEX outbox_events_ready
  ON outbox_events (available_at)
  WHERE status = 'pending';

-- ─────────────────────────────── Papéis de banco ───────────────────────────────

-- Papéis de grupo, sem login. O usuário do app só pode assumi-los (ver
-- scripts/ensure-app-role.ts). São do servidor inteiro, não deste banco, e por isso
-- podem já existir: o banco de teste e o shadow database passam por aqui também.
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['agendaia_tenant', 'agendaia_system'] LOOP
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
      END IF;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      NULL; -- outro banco do mesmo servidor criou o papel ao mesmo tempo
    END;
  END LOOP;
END
$$;

CREATE SCHEMA IF NOT EXISTS app;

GRANT USAGE ON SCHEMA public TO agendaia_tenant, agendaia_system;
GRANT USAGE ON SCHEMA app TO agendaia_tenant;

-- Tenant da transação atual, definido por withTenant. Sem ele é nulo, e nulo não
-- casa com linha nenhuma.
CREATE OR REPLACE FUNCTION app.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- Toda tabela de negócio passa por aqui, inclusive as criadas em migrations futuras.
CREATE OR REPLACE FUNCTION app.protect_tenant_table(target regclass, privileges text) RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s TO agendaia_tenant '
    'USING (tenant_id = app.current_tenant_id()) '
    'WITH CHECK (tenant_id = app.current_tenant_id())',
    target
  );
  EXECUTE format('GRANT %s ON %s TO agendaia_tenant', privileges, target);
END
$$;

REVOKE EXECUTE ON FUNCTION app.protect_tenant_table(regclass, text) FROM PUBLIC;

-- ──────────────────────────── Acesso dentro do tenant ────────────────────────────

-- Configuração que a equipe monta e desmonta livremente.
SELECT app.protect_tenant_table('business_hours', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('business_closures', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('professional_shifts', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('professional_breaks', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('time_blocks', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('professional_services', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('reminder_rules', 'SELECT, INSERT, UPDATE, DELETE');

-- Nascem junto com o negócio.
SELECT app.protect_tenant_table('tenant_settings', 'SELECT, UPDATE');
SELECT app.protect_tenant_table('ai_settings', 'SELECT, UPDATE');

-- Têm histórico apontando para elas: desativa, cancela ou anonimiza, nunca apaga.
SELECT app.protect_tenant_table('professionals', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('services', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('memberships', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('customers', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('appointments', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('reminders', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('waitlist_entries', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('waitlist_offers', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('messaging_channels', 'SELECT, INSERT, UPDATE');
SELECT app.protect_tenant_table('outbox_events', 'SELECT, INSERT, UPDATE');

-- Têm prazo de retenção: a rotina de limpeza precisa apagar.
SELECT app.protect_tenant_table('conversations', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('messages', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('phone_verifications', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('idempotency_keys', 'SELECT, INSERT, UPDATE, DELETE');
SELECT app.protect_tenant_table('ai_runs', 'SELECT, INSERT, DELETE');

-- Auditoria não se reescreve.
SELECT app.protect_tenant_table('audit_logs', 'SELECT, INSERT');

-- tenants: o negócio vê e edita a si mesmo. Suspender é decisão da plataforma, então
-- status fica fora.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants TO agendaia_tenant
  USING (id = app.current_tenant_id())
  WITH CHECK (id = app.current_tenant_id());
GRANT SELECT, UPDATE (name, slug, phone, timezone, updated_at) ON tenants TO agendaia_tenant;

-- users é global: cada negócio enxerga só a própria equipe, e nunca o hash da senha.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_team ON users FOR SELECT TO agendaia_tenant
  USING (EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant_id()
  ));
GRANT SELECT (id, email, name, disabled_at) ON users TO agendaia_tenant;

-- ─────────────────────── Acesso antes de conhecer o tenant ───────────────────────

-- Só o que login e validação de sessão precisam. Cliente, agenda e conversa ficam de
-- fora de propósito: uma falha nesse caminho não alcança dado de cliente.
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY system_access ON tenants FOR SELECT TO agendaia_system USING (true);
CREATE POLICY system_access ON users FOR SELECT TO agendaia_system USING (true);
CREATE POLICY system_access ON memberships FOR SELECT TO agendaia_system USING (true);
CREATE POLICY system_access ON sessions TO agendaia_system USING (true) WITH CHECK (true);

GRANT SELECT ON tenants, users, memberships TO agendaia_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO agendaia_system;
