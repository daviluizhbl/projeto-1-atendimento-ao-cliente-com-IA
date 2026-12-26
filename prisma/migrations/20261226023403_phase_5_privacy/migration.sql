-- Exportar, apagar e não guardar para sempre (Fase 5). Motivos em docs/DECISIONS.md (decisão 69).

-- ─────────────────────────── Login sem vínculo nenhum ───────────────────────────

-- Um vínculo novo barra a exclusão do login, em vez de sumir junto com ele: quem limpa pode ter
-- olhado um instante antes de a pessoa aceitar o convite.
ALTER TABLE memberships
  DROP CONSTRAINT memberships_user_id_fkey,
  ADD CONSTRAINT memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE POLICY without_business ON users FOR DELETE TO agendaia_system
  USING (
    NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id)
    -- Com um convite em aberto, a pessoa ainda vai entrar com a senha que tem.
    AND NOT EXISTS (
      SELECT 1 FROM member_invites i
      WHERE i.email = users.email AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    )
  );
GRANT DELETE ON users TO agendaia_system;

-- ─────────────────────────── O que já cumpriu seu papel ───────────────────────────

-- As políticas destas tabelas valem para tudo. As restritivas cortam da exclusão o que ainda está
-- em curso, mesmo que quem apaga erre a conta do prazo.
CREATE POLICY only_finished ON member_invites AS RESTRICTIVE FOR DELETE TO agendaia_system
  USING (accepted_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at < now());
GRANT DELETE ON member_invites TO agendaia_system;

CREATE POLICY only_finished ON outbox_events AS RESTRICTIVE FOR DELETE TO agendaia_tenant
  USING (status = 'done' OR dismissed_at IS NOT NULL);
GRANT DELETE ON outbox_events TO agendaia_tenant;

-- ──────────────────────────────────── Prazos ────────────────────────────────────

-- O ID que reconhece uma mensagem repetida some junto com o texto, e a Meta insiste por dias.
ALTER TABLE tenant_settings
  ADD CONSTRAINT tenant_settings_valid_retention CHECK (
    message_retention_days BETWEEN 30 AND 3650
    AND inactive_customer_retention_days BETWEEN 90 AND 3650
  );

-- A linha fica para sempre, sem o texto. Sem estes índices, a limpeza leria a tabela inteira a
-- cada volta para achar o pouco que venceu.
CREATE INDEX messages_with_text ON messages (tenant_id, created_at)
  WHERE body IS NOT NULL OR external_id IS NOT NULL OR quoted_external_id IS NOT NULL;

CREATE INDEX ai_runs_with_output ON ai_runs (tenant_id, created_at) WHERE output IS NOT NULL;
