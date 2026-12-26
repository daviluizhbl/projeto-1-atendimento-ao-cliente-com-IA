-- Teto diário de mensagens pagas (Fase 5). Motivos em docs/DECISIONS.md (decisão 68).

ALTER TABLE tenant_settings
  ADD COLUMN daily_message_limit integer NOT NULL DEFAULT 500,
  -- Com menos que isto, metade para os códigos já não atenderia ninguém.
  ADD CONSTRAINT tenant_settings_valid_daily_message_limit
    CHECK (daily_message_limit BETWEEN 10 AND 10000);

CREATE TABLE daily_messages (
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE ON UPDATE CASCADE,
  day date NOT NULL,
  sent integer NOT NULL DEFAULT 0,
  codes integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day),
  CONSTRAINT daily_messages_valid_counts CHECK (codes >= 0 AND codes <= sent)
);

SELECT app.protect_tenant_table('daily_messages', 'SELECT, INSERT, UPDATE');
