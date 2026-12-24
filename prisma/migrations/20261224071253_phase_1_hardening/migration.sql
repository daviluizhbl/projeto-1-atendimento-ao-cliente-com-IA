-- Correções da revisão de segurança do fim da Fase 1. Motivos em docs/DECISIONS.md.

-- ─────────────────────── Uma escrita por vez em cada agenda ───────────────────────

-- A constraint sozinha garante um único vencedor, mas não uma resposta previsível: duas
-- inserções simultâneas na mesma faixa podem esperar uma pela outra, e o Postgres desfaz
-- uma delas por deadlock (40P01) depois de um segundo, em vez de acusar conflito (23P01).
-- Com a trava, a segunda espera a primeira terminar. Vale até o fim da transação.
CREATE FUNCTION app.lock_agenda(professional_id uuid) RETURNS void
  LANGUAGE sql
  AS $$ SELECT pg_advisory_xact_lock(hashtextextended(professional_id::text, 0)) $$;

CREATE FUNCTION app.lock_agenda_before_write() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM app.lock_agenda(NEW.professional_id);
  RETURN NEW;
END
$$;

-- Só quem passa a ocupar horário precisa da trava: cancelar não disputa nada.
CREATE TRIGGER appointments_lock_agenda
  BEFORE INSERT OR UPDATE OF professional_id, blocked_from, blocked_until, status ON appointments
  FOR EACH ROW
  WHEN (NEW.status IN ('pending_confirmation', 'confirmed', 'completed'))
  EXECUTE FUNCTION app.lock_agenda_before_write();

-- ────────────────────────────── Cliente sem telefone ──────────────────────────────

-- Quem usa nome de usuário no WhatsApp chega sem telefone, só com o ID da Meta. E quem
-- agenda no balcão pode dar só o nome. Basta haver algo que identifique a pessoa.
ALTER TABLE customers ADD COLUMN whatsapp_user_id text;

CREATE UNIQUE INDEX customers_tenant_id_whatsapp_user_id_key
  ON customers (tenant_id, whatsapp_user_id);

ALTER TABLE customers
  DROP CONSTRAINT customers_identified_or_anonymized,
  ADD CONSTRAINT customers_identified_or_anonymized CHECK (
    (anonymized_at IS NULL) = (num_nonnulls(name, phone, whatsapp_user_id) > 0)
  );

-- ─────────────────────────────────── Retenção ───────────────────────────────────

-- O texto some no prazo; a linha fica, e com ela o custo e a latência da IA.
ALTER TABLE messages ALTER COLUMN body DROP NOT NULL;
GRANT UPDATE (output) ON ai_runs TO agendaia_tenant;

-- ──────────────────────────────── Privilégio mínimo ────────────────────────────────

-- O webhook descobre o negócio pelo número. Quem pudesse registrar o número de outro
-- receberia as conversas dele. Cadastrar é ação da plataforma; o negócio só liga e desliga.
REVOKE INSERT, UPDATE ON messaging_channels FROM agendaia_tenant;
GRANT UPDATE (active, updated_at) ON messaging_channels TO agendaia_tenant;

-- Vínculo não troca de pessoa: as sessões abertas iriam junto. E nenhum negócio cria
-- vínculo sozinho: a entrada na equipe será por convite aceito (Fase 4).
REVOKE INSERT, UPDATE ON memberships FROM agendaia_tenant;
GRANT UPDATE (role, professional_id, can_view_all_schedules, disabled_at, updated_at)
  ON memberships TO agendaia_tenant;

-- ───────────────────────── Desativar encerra as sessões ─────────────────────────

-- Sem isto, reativar a pessoa devolveria o acesso ao aparelho que ela perdeu. Fica no
-- banco para valer em qualquer caminho. SECURITY DEFINER porque o negócio, que desativa,
-- não enxerga a tabela de sessões.
CREATE FUNCTION app.end_member_sessions() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
  AS $$
BEGIN
  DELETE FROM public.sessions WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id;
  RETURN NULL;
END
$$;

CREATE FUNCTION app.end_user_sessions() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
  AS $$
BEGIN
  DELETE FROM public.sessions WHERE user_id = NEW.id;
  RETURN NULL;
END
$$;

REVOKE EXECUTE ON FUNCTION app.end_member_sessions(), app.end_user_sessions() FROM PUBLIC;

CREATE TRIGGER memberships_end_sessions
  AFTER UPDATE OF disabled_at ON memberships
  FOR EACH ROW
  WHEN (NEW.disabled_at IS NOT NULL)
  EXECUTE FUNCTION app.end_member_sessions();

-- Trocar a senha também encerra: é o que se faz quando alguém a descobriu.
CREATE TRIGGER users_end_sessions
  AFTER UPDATE OF disabled_at, password_hash ON users
  FOR EACH ROW
  WHEN (NEW.disabled_at IS NOT NULL OR NEW.password_hash IS DISTINCT FROM OLD.password_hash)
  EXECUTE FUNCTION app.end_user_sessions();

-- ──────────────────────────────────── Outbox ────────────────────────────────────

-- Quem pega um evento empurra available_at. Se morrer no meio, o prazo vence e o evento
-- volta à varredura: por isso o índice cobre também os que estão em processamento.
DROP INDEX outbox_events_ready;
CREATE INDEX outbox_events_ready
  ON outbox_events (available_at)
  WHERE status IN ('pending', 'processing');

-- ───────────────────────────────────── Fuso ─────────────────────────────────────

-- Toda regra de horário parte do fuso. A própria conversão recusa nome que não existe; o
-- formato Região/Cidade deixa de fora o que só o Postgres entende, como "BRT3BRST,M10.3.0/0".
ALTER TABLE tenants
  ADD CONSTRAINT tenants_known_timezone CHECK (
    timezone ~ '^(UTC|[A-Z][A-Za-z]+/[A-Za-z0-9_+/-]+)$'
    AND (timestamptz 'epoch' AT TIME ZONE timezone) IS NOT NULL
  );
