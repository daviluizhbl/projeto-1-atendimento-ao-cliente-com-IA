import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { createPrismaClient } from "@/server/platform/db/connection";
import { allOrNothing } from "../../scripts/new-migration";
import { adminDb } from "../support/fixtures";

// Convenções que uma migration futura pode quebrar sem que nenhuma tela perceba.

const names = async (query: Promise<{ name: string }[]>) => (await query).map(({ name }) => name);

describe("migrations", () => {
  /** A última de antes da regra. Migration aplicada não se edita. */
  const LAST_WITHOUT_RULE = "20261226035527_phase_5_count_message_once";
  const isAllOrNothing = (sql: string) =>
    /^BEGIN;\n[\s\S]*\nCOMMIT;$/.test(sql.trim()) || sql.includes("CONCURRENTLY");

  it("toda migration nova é tudo ou nada", () => {
    expect(isAllOrNothing(allOrNothing("CREATE TABLE nova ();"))).toBe(true);
    const halfway = readdirSync("prisma/migrations")
      .filter((name) => /^\d/.test(name) && name > LAST_WITHOUT_RULE)
      .filter((name) => {
        const sql = readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8");
        return !isAllOrNothing(sql);
      });
    expect(halfway).toEqual([]);
  });
});

describe("convenções do schema", () => {
  it("toda tabela tem Row Level Security ligado", async () => {
    const unprotected = await names(adminDb.$queryRaw`
      SELECT relname::text AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
        AND NOT relrowsecurity AND relname <> '_prisma_migrations'`);
    expect(unprotected).toEqual([]);
  });

  it("toda tabela com tenant_id tem a política de isolamento, menos sessions", async () => {
    const withoutPolicy = await names(adminDb.$queryRaw`
      SELECT c.table_name AS name FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id'
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies p
          WHERE p.schemaname = 'public' AND p.tablename = c.table_name
            AND p.policyname = 'tenant_isolation'
            AND p.qual = '(tenant_id = app.current_tenant_id())'
            AND p.with_check = '(tenant_id = app.current_tenant_id())')`);
    // Sessão não é visível para o negócio: só o login mexe nela.
    expect(withoutPolicy).toEqual(["sessions"]);
  });

  it("só o negócio, a pessoa e a senha dela existem fora de um negócio", async () => {
    const shared = await names(adminDb.$queryRaw`
      SELECT relname::text AS name FROM pg_class c
      WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
        AND NOT EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      ORDER BY 1`);
    expect(shared).toEqual(["_prisma_migrations", "password_resets", "tenants", "users"]);
  });

  it("nenhuma política além das conhecidas abre uma tabela", async () => {
    // Políticas se somam: uma segunda, mais frouxa, anularia tenant_isolation.
    const others = await names(adminDb.$queryRaw`
      SELECT tablename || ' ' || policyname || ' ' || roles::text AS name FROM pg_policies
      WHERE schemaname = 'public'
        AND NOT (policyname = 'tenant_isolation' AND roles = '{agendaia_tenant}')
      ORDER BY 1`);
    expect(others).toEqual([
      "member_invites only_finished {agendaia_system}",
      "member_invites system_access {agendaia_system}",
      "memberships invited {agendaia_system}",
      "memberships system_access {agendaia_system}",
      "messaging_channels system_access {agendaia_system}",
      "outbox_events only_finished {agendaia_tenant}",
      "outbox_events system_access {agendaia_system}",
      "password_resets system_access {agendaia_system}",
      "sessions system_access {agendaia_system}",
      "tenant_slugs system_access {agendaia_system}",
      "tenants system_access {agendaia_system}",
      "users asked_for_reset {agendaia_system}",
      "users invited {agendaia_system}",
      "users own_team {agendaia_tenant}",
      "users system_access {agendaia_system}",
      "users without_business {agendaia_system}",
    ]);
  });

  it("nenhuma view lê as tabelas com os privilégios do dono", async () => {
    // O dono ignora o RLS. View comum pode abrir mão disso; materializada, não.
    const views = await names(adminDb.$queryRaw`
      SELECT relname::text AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind IN ('v', 'm')
        AND (relkind = 'm' OR NOT coalesce(
          reloptions && ARRAY['security_invoker=true', 'security_invoker=on'], false))`);
    expect(views).toEqual([]);
  });

  it("só as funções conhecidas rodam com os privilégios do dono", async () => {
    const functions = await names(adminDb.$queryRaw`
      SELECT oid::regprocedure::text AS name FROM pg_proc
      WHERE prosecdef AND pronamespace IN ('public'::regnamespace, 'app'::regnamespace)
      ORDER BY 1`);
    expect(functions).toEqual(["app.end_member_sessions()", "app.end_user_sessions()"]);
  });

  it("os papéis do app só leem e gravam linhas", async () => {
    // TRUNCATE, por exemplo, apaga a tabela inteira sem passar pelo RLS.
    const excessive = await names(adminDb.$queryRaw`
      SELECT c.relname || ' ' || a.privilege_type || ' ' || a.grantee::regrole AS name
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.relnamespace = 'public'::regnamespace AND a.grantee <> c.relowner
        AND a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')`);
    // Só para numerar os eventos: não dá para ler nem voltar a sequência.
    expect(excessive).toEqual(["outbox_events_sequence_seq USAGE agendaia_tenant"]);
  });

  it("toda chave estrangeira entre tabelas de negócio inclui tenant_id", async () => {
    const loose = await names(adminDb.$queryRaw`
      SELECT fk.conname::text AS name
      FROM pg_constraint fk
      JOIN pg_attribute target ON target.attrelid = fk.confrelid AND target.attname = 'tenant_id'
      JOIN pg_attribute source ON source.attrelid = fk.conrelid AND source.attname = 'tenant_id'
      WHERE fk.contype = 'f'
        AND NOT (source.attnum = ANY (fk.conkey) AND target.attnum = ANY (fk.confkey))`);
    expect(loose).toEqual([]);
  });

  it("juntar dois cadastros do mesmo cliente alcança toda tabela ligada a ele", async () => {
    const linked = await names(adminDb.$queryRaw`
      SELECT conrelid::regclass::text AS name FROM pg_constraint
      WHERE contype = 'f' AND confrelid = 'customers'::regclass ORDER BY 1`);
    // Tabela nova aqui precisa entrar em customers/merge-customers.ts.
    expect(linked).toEqual(["appointments", "conversations", "waitlist_entries"]);
  });

  it("todo instante é gravado com fuso", async () => {
    const naive = await names(adminDb.$queryRaw`
      SELECT table_name || '.' || column_name AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'timestamp without time zone'`);
    expect(naive).toEqual([]);
  });

  it("schema.prisma e migrations descrevem o mesmo banco", async () => {
    // Sai com código 2, e o teste falha, se houver mudança sem migration.
    await promisify(execFile)(
      "npx",
      [
        ...["prisma", "migrate", "diff", "--exit-code"],
        ...["--from-config-datasource", "--to-schema", "prisma/schema.prisma"],
      ],
      { env: process.env },
    );
  });
});

describe("fuso da conexão", () => {
  it("grava e lê o instante certo mesmo com o banco configurado em outro fuso", async () => {
    const client = createPrismaClient(process.env.DATABASE_ADMIN_URL ?? "");
    const [server] = await client.$queryRaw<{ banco: string; sessao: string }[]>`
      SELECT (SELECT setconfig[1] FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase
              WHERE d.datname = current_database()) AS banco,
             current_setting('TimeZone') AS sessao`;
    // O banco de teste nasce em America/Sao_Paulo de propósito.
    expect(server).toEqual({ banco: "TimeZone=America/Sao_Paulo", sessao: "UTC" });

    const instant = new Date("2027-01-15T18:00:00.000Z");
    const user = await client.user.create({
      data: { email: "fuso@exemplo.test", name: "Fuso", passwordHash: "x", createdAt: instant },
    });
    // Compara o que está no disco, sem depender da leitura do Prisma, que sofre do mesmo mal.
    const [stored] = await client.$queryRaw<{ epoch: number }[]>`
      SELECT extract(epoch FROM created_at)::float8 AS epoch FROM users WHERE id = ${user.id}::uuid`;
    expect(stored?.epoch).toBe(instant.getTime() / 1000);
    expect(user.createdAt).toEqual(instant);
    await client.$disconnect();
  });
});
