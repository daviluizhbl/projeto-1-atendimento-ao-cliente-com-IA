-- Painel e página pública (Fase 4). Motivos em docs/DECISIONS.md.

-- ──────────────────────────── O que o negócio conta de si ────────────────────────────

ALTER TABLE tenants
  ADD COLUMN address text,
  ADD COLUMN payment_methods text;

GRANT UPDATE (address, payment_methods) ON tenants TO agendaia_tenant;

CREATE TABLE ready_answers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE ON UPDATE CASCADE,
  title text NOT NULL,
  keywords text[],
  answer text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL,
  -- Sem palavra nenhuma, ela nunca seria dita.
  CONSTRAINT ready_answers_reachable CHECK (coalesce(cardinality(keywords), 0) > 0)
);

CREATE UNIQUE INDEX ready_answers_tenant_id_title_key ON ready_answers (tenant_id, title);

SELECT app.protect_tenant_table('ready_answers', 'SELECT, INSERT, UPDATE, DELETE');

-- ──────────────────────────── Endereço antigo não se perde ────────────────────────────

CREATE TABLE tenant_slugs (
  slug text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX tenant_slugs_tenant_id_idx ON tenant_slugs (tenant_id);

INSERT INTO tenant_slugs (slug, tenant_id, created_at) SELECT slug, id, created_at FROM tenants;

SELECT app.protect_tenant_table('tenant_slugs', 'SELECT, INSERT');

-- O link público chega com um endereço, atual ou antigo, antes de se saber de quem ele é.
CREATE POLICY system_access ON tenant_slugs FOR SELECT TO agendaia_system USING (true);
GRANT SELECT ON tenant_slugs TO agendaia_system;

-- Fica no banco para valer também para quem cria o negócio por fora do app. Endereço que já
-- foi de outro não aparece aqui, por causa do RLS, e a inserção esbarra na chave primária.
CREATE FUNCTION app.keep_slug() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_slugs WHERE slug = NEW.slug AND tenant_id = NEW.id
  ) THEN
    INSERT INTO public.tenant_slugs (slug, tenant_id) VALUES (NEW.slug, NEW.id);
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER tenants_keep_slug
  AFTER INSERT OR UPDATE OF slug ON tenants
  FOR EACH ROW
  EXECUTE FUNCTION app.keep_slug();

-- ─────────────────────────────────── Convites ───────────────────────────────────

CREATE TABLE member_invites (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE ON UPDATE CASCADE,
  email text NOT NULL,
  role member_role NOT NULL,
  professional_id uuid,
  can_view_all_schedules boolean NOT NULL DEFAULT false,
  token_hash text,
  expires_at timestamptz(3) NOT NULL,
  accepted_at timestamptz(3),
  revoked_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL,
  CONSTRAINT member_invites_tenant_id_professional_id_fkey
    FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals (tenant_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT member_invites_normalized_email CHECK (email = lower(btrim(email))),
  CONSTRAINT member_invites_one_outcome CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE UNIQUE INDEX member_invites_token_hash_key ON member_invites (token_hash);

-- Convidar de novo renova o convite que está no ar, em vez de abrir outro.
CREATE UNIQUE INDEX member_invites_one_open_per_email
  ON member_invites (tenant_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

SELECT app.protect_tenant_table('member_invites', 'SELECT, INSERT, UPDATE');

-- Quem aceita ainda não tem sessão nem negócio: entra pelo papel do login.
CREATE POLICY system_access ON member_invites TO agendaia_system USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE (accepted_at, updated_at) ON member_invites TO agendaia_system;

-- "Ninguém entra na equipe sem convite" vale no banco: a conta e o vínculo só nascem com um
-- convite em aberto para aquele e-mail, com o papel que ele deu.
CREATE POLICY invited ON users FOR INSERT TO agendaia_system
  WITH CHECK (EXISTS (
    SELECT 1 FROM member_invites i
    WHERE i.email = users.email AND i.accepted_at IS NULL AND i.revoked_at IS NULL
  ));
GRANT INSERT (id, email, name, password_hash, created_at, updated_at) ON users TO agendaia_system;

CREATE POLICY invited ON memberships FOR INSERT TO agendaia_system
  WITH CHECK (EXISTS (
    SELECT 1 FROM member_invites i JOIN users u ON u.email = i.email
    WHERE u.id = memberships.user_id
      AND i.tenant_id = memberships.tenant_id
      AND i.role = memberships.role
      AND i.can_view_all_schedules = memberships.can_view_all_schedules
      AND (memberships.professional_id IS NULL OR i.professional_id = memberships.professional_id)
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL
  ));
GRANT INSERT (
  id, tenant_id, user_id, role, professional_id, can_view_all_schedules, created_at, updated_at
) ON memberships TO agendaia_system;

-- ───────────────────────────────── Esqueci a senha ─────────────────────────────────

CREATE TABLE password_resets (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  used_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX password_resets_token_hash_key ON password_resets (token_hash);
CREATE INDEX password_resets_user_id_idx ON password_resets (user_id);

ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_access ON password_resets TO agendaia_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE (used_at), DELETE ON password_resets TO agendaia_system;

-- E a senha só muda enquanto houver um pedido em aberto da própria pessoa.
CREATE POLICY asked_for_reset ON users FOR UPDATE TO agendaia_system
  USING (EXISTS (
    SELECT 1 FROM password_resets r WHERE r.user_id = users.id AND r.used_at IS NULL
  ))
  WITH CHECK (true);
GRANT UPDATE (password_hash, updated_at) ON users TO agendaia_system;

-- ──────────────────────────────── Envio que falhou ────────────────────────────────

ALTER TABLE outbox_events ADD COLUMN dismissed_at timestamptz(3);

-- O painel conta estes a cada poucos segundos, para avisar a equipe.
CREATE INDEX outbox_events_stuck
  ON outbox_events (tenant_id, sequence)
  WHERE status = 'dead' AND dismissed_at IS NULL;
