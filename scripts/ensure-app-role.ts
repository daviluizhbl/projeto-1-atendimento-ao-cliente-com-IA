import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client, escapeIdentifier, escapeLiteral } from "pg";

export interface DatabaseUrls {
  DATABASE_URL: string;
  DATABASE_ADMIN_URL: string;
}

/**
 * Cria ou atualiza o usuário de banco do app a partir da própria DATABASE_URL, para que a
 * senha exista em um lugar só. Roda depois das migrations, que criam os papéis de grupo.
 *
 * O usuário não tem privilégio próprio: só pode assumir agendaia_tenant e agendaia_system.
 */
export async function ensureAppRole(urls: DatabaseUrls): Promise<void> {
  const app = new URL(urls.DATABASE_URL);
  const admin = new URL(urls.DATABASE_ADMIN_URL);
  const user = decodeURIComponent(app.username);
  const password = decodeURIComponent(app.password);

  if (!user || !password) throw new Error("DATABASE_URL precisa ter usuário e senha.");
  if (app.username === admin.username) {
    throw new Error(
      "DATABASE_URL e DATABASE_ADMIN_URL usam o mesmo usuário: o app rodaria como dono do banco, sem isolamento.",
    );
  }

  const client = new Client({ connectionString: urls.DATABASE_ADMIN_URL });
  await client.connect();
  try {
    await createOrUpdateRole(client, user, password);
    await assertUnprivileged(client, user);
  } finally {
    await client.end();
  }
}

async function createOrUpdateRole(client: Client, user: string, password: string): Promise<void> {
  const role = escapeIdentifier(user);
  const { rowCount } = await client.query("SELECT FROM pg_roles WHERE rolname = $1", [user]);
  const verb = rowCount ? "ALTER" : "CREATE";
  // NOINHERIT: pertencer ao grupo não basta, é preciso assumi-lo dentro da transação.
  await client.query(`${verb} ROLE ${role} LOGIN NOINHERIT PASSWORD ${escapeLiteral(password)}`);
  await client.query(`ALTER ROLE ${role} SET timezone TO 'UTC'`);
  await client.query(`GRANT agendaia_tenant, agendaia_system TO ${role}`);
}

/** Um usuário preexistente pode ter privilégio demais, e aí o isolamento seria só aparente. */
async function assertUnprivileged(client: Client, user: string): Promise<void> {
  const { rows } = await client.query<{ bypasses: boolean; reads_directly: boolean }>(
    `SELECT rolsuper OR rolbypassrls AS bypasses,
            has_table_privilege(oid, 'public.customers', 'SELECT') AS reads_directly
       FROM pg_roles WHERE rolname = $1`,
    [user],
  );
  if (rows[0]?.bypasses || rows[0]?.reads_directly) {
    throw new Error(
      `O usuário "${user}" acessa os dados sem passar pelo isolamento entre negócios. Use um usuário novo em DATABASE_URL.`,
    );
  }
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { DATABASE_URL, DATABASE_ADMIN_URL } = process.env;
  if (!DATABASE_URL || !DATABASE_ADMIN_URL) {
    throw new Error("Defina DATABASE_URL e DATABASE_ADMIN_URL (veja .env.example).");
  }
  await ensureAppRole({ DATABASE_URL, DATABASE_ADMIN_URL });
  console.log(`Usuário de banco do app pronto: ${new URL(DATABASE_URL).username}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
