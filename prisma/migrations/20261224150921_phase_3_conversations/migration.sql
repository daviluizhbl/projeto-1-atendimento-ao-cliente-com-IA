-- Conversa pelo WhatsApp, IA e fila (Fase 3). Motivos em docs/DECISIONS.md.

ALTER TABLE customers ADD COLUMN opted_out_at timestamptz(3);

ALTER TABLE messages
  ADD COLUMN sent_at timestamptz(3),
  ADD COLUMN handled_at timestamptz(3),
  ADD COLUMN error_code text;

-- ─────────────────────────────── Horário de silêncio ───────────────────────────────

ALTER TABLE tenant_settings
  ADD COLUMN quiet_from_minute smallint NOT NULL DEFAULT 1320,
  ADD COLUMN quiet_until_minute smallint NOT NULL DEFAULT 480,
  ADD CONSTRAINT tenant_settings_valid_quiet_hours CHECK (
    quiet_from_minute BETWEEN 0 AND 1439 AND quiet_until_minute BETWEEN 0 AND 1439
  );

-- ────────────────────────────── Uma mensagem por vez ──────────────────────────────

ALTER TABLE outbox_events
  ADD COLUMN ordering_key text,
  ADD COLUMN sequence bigserial NOT NULL,
  ADD COLUMN sent_at timestamptz(3);

GRANT USAGE ON SEQUENCE outbox_events_sequence_seq TO agendaia_tenant;

-- A varredura só pega o primeiro evento inacabado de cada chave, e este índice é o que o acha.
CREATE INDEX outbox_events_ordering
  ON outbox_events (tenant_id, ordering_key, sequence)
  WHERE status IN ('pending', 'processing') AND ordering_key IS NOT NULL;

GRANT SELECT (ordering_key, sequence) ON outbox_events TO agendaia_system;

-- ─────────────────────────────────── Webhook ───────────────────────────────────

-- O webhook chega com o número que recebeu a mensagem e precisa descobrir de quem ele é.
CREATE POLICY system_access ON messaging_channels FOR SELECT TO agendaia_system USING (true);
GRANT SELECT (id, tenant_id, provider, external_id, active)
  ON messaging_channels TO agendaia_system;
