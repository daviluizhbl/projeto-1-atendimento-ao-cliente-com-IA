-- Correções da revisão do acesso no fim da Fase 4. Motivos em docs/DECISIONS.md (decisão 53).

-- ──────────────────────────── Convite de quem já saiu ────────────────────────────

-- Quem perde o direito de convidar faz vencer os convites que mandou: é por aqui que se acham.
-- Nulo só nos convites anteriores a esta coluna.
ALTER TABLE member_invites
  ADD COLUMN invited_by_id uuid,
  ADD CONSTRAINT member_invites_tenant_id_invited_by_id_fkey
    FOREIGN KEY (tenant_id, invited_by_id) REFERENCES memberships (tenant_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────────────────────── Um link de senha por vez ─────────────────────────────

-- Dois pedidos juntos deixavam dois links valendo. Com um pedido por pessoa, o segundo troca o
-- link do primeiro. Os repetidos que já existem são sobra disso: fica o mais novo.
DELETE FROM password_resets older USING password_resets newer
  WHERE older.user_id = newer.user_id
    AND (older.created_at, older.id) < (newer.created_at, newer.id);

DROP INDEX password_resets_user_id_idx;
CREATE UNIQUE INDEX password_resets_user_id_key ON password_resets (user_id);

GRANT UPDATE (token_hash, expires_at, created_at) ON password_resets TO agendaia_system;

-- ─────────────────────────── Vencido não é em aberto ───────────────────────────

-- O app já confere o prazo. Aqui é a segunda barreira, com o relógio do banco.
ALTER POLICY invited ON users
  WITH CHECK (EXISTS (
    SELECT 1 FROM member_invites i
    WHERE i.email = users.email
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
  ));

ALTER POLICY invited ON memberships
  WITH CHECK (EXISTS (
    SELECT 1 FROM member_invites i JOIN users u ON u.email = i.email
    WHERE u.id = memberships.user_id
      AND i.tenant_id = memberships.tenant_id
      AND i.role = memberships.role
      AND i.can_view_all_schedules = memberships.can_view_all_schedules
      AND (memberships.professional_id IS NULL OR i.professional_id = memberships.professional_id)
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
  ));

ALTER POLICY asked_for_reset ON users
  USING (EXISTS (
    SELECT 1 FROM password_resets r
    WHERE r.user_id = users.id AND r.used_at IS NULL AND r.expires_at > now()
  ));
