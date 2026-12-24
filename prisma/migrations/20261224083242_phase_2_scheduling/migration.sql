-- Backend da agenda (Fase 2). Motivos em docs/DECISIONS.md.

-- ────────────────────────── Várias agendas de uma vez ──────────────────────────

-- "Qualquer profissional", remarcação e bloqueio do negócio todo travam mais de uma agenda.
-- Pedidas sempre na mesma ordem, duas transações nunca esperam uma pela outra.
CREATE FUNCTION app.lock_agendas(professional_ids uuid[]) RETURNS void
  LANGUAGE plpgsql
  AS $$
DECLARE
  professional_id uuid;
BEGIN
  FOR professional_id IN SELECT DISTINCT unnest(professional_ids) ORDER BY 1 LOOP
    PERFORM app.lock_agenda(professional_id);
  END LOOP;
END
$$;

-- O motor de disponibilidade precisa saber até onde um atendimento pode se estender ao
-- buscar os vizinhos dele. A duração já tinha teto de um dia; os intervalos, não.
ALTER TABLE services
  DROP CONSTRAINT services_buffers_not_negative,
  ADD CONSTRAINT services_valid_buffers CHECK (
    buffer_before_minutes BETWEEN 0 AND 1440 AND buffer_after_minutes BETWEEN 0 AND 1440
  );

-- ──────────────────────────── Sessão da página pública ────────────────────────────

-- Quem acerta o código ganha uma sessão curta, presa a este telefone e a este negócio.
ALTER TABLE phone_verifications
  ADD COLUMN session_token_hash text,
  ADD COLUMN session_expires_at timestamptz(3),
  ADD CONSTRAINT phone_verifications_session_after_code CHECK (
    (session_token_hash IS NULL) = (session_expires_at IS NULL)
    AND (session_token_hash IS NULL OR consumed_at IS NOT NULL)
  );

CREATE UNIQUE INDEX phone_verifications_session_token_hash_key
  ON phone_verifications (session_token_hash);

-- ──────────────────────────────────── Outbox ────────────────────────────────────

ALTER TABLE outbox_events ADD COLUMN correlation_id text;

-- O worker varre os eventos prontos de todos os negócios antes de saber de quem é cada um.
-- Lê só o que diz qual evento pegar, nunca o conteúdo: para processar, entra pelo negócio.
CREATE POLICY system_access ON outbox_events FOR SELECT TO agendaia_system USING (true);
GRANT SELECT (id, tenant_id, status, available_at) ON outbox_events TO agendaia_system;
