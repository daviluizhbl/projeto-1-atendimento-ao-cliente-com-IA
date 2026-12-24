import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../../scripts/ensure-app-role";
import { adminDb } from "../support/fixtures";

const DATABASE_ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? "";

const urlFor = (username: string, password = "senha-de-teste") => {
  const url = new URL(DATABASE_ADMIN_URL);
  Object.assign(url, { username, password });
  return url.toString();
};

// Usuários de banco são do servidor inteiro, não deste banco de teste.
const BYPASSES = "agendaia_teste_bypass";
const READS = "agendaia_teste_leitura";
const dropRoles = async () => {
  for (const role of [BYPASSES, READS]) {
    await adminDb.$executeRawUnsafe(`
      DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN
          DROP OWNED BY ${role};
          DROP ROLE ${role};
        END IF;
      END $$`);
  }
};

describe("usuário de banco do app", () => {
  beforeAll(async () => {
    await dropRoles();
    await adminDb.$executeRawUnsafe(`CREATE ROLE ${BYPASSES} BYPASSRLS`);
    await adminDb.$executeRawUnsafe(`CREATE ROLE ${READS}`);
    await adminDb.$executeRawUnsafe(`GRANT SELECT ON customers TO ${READS}`);
  });
  afterAll(dropRoles);

  it("não pode ser o dono do banco", async () => {
    const attempt = ensureAppRole({ DATABASE_URL: DATABASE_ADMIN_URL, DATABASE_ADMIN_URL });
    await expect(attempt).rejects.toThrow(/mesmo usuário/);
  });

  it.each([BYPASSES, READS])("%s já alcança os dados por fora: é recusado", async (role) => {
    const attempt = ensureAppRole({ DATABASE_URL: urlFor(role), DATABASE_ADMIN_URL });
    await expect(attempt).rejects.toThrow(/sem passar pelo isolamento/);
  });

  it("precisa de senha", async () => {
    const attempt = ensureAppRole({ DATABASE_URL: urlFor("agendaia_x", ""), DATABASE_ADMIN_URL });
    await expect(attempt).rejects.toThrow(/usuário e senha/);
  });
});
