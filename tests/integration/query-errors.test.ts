import { inspect } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { OverloadedError } from "@/server/platform/errors";
import { createBusiness } from "../support/fixtures";

// Quem registra um erro nem sempre é o nosso logger: o Next e o próprio Node também escrevem
// no console. Por isso o dado pessoal sai do erro na origem.

const PERSON = { name: "Fulana de Tal", phone: "11999990000" };

let tenantId: string;
beforeAll(async () => {
  ({ tenantId } = await createBusiness());
});

const failure = (work: (db: TenantDb) => Promise<unknown>) =>
  withTenant(tenantId, work).then(
    () => Promise.reject(new Error("a operação foi aceita")),
    (error: unknown) => error as Error,
  );

describe("erro de consulta não carrega dado de cliente", () => {
  it("quando a consulta está malformada", async () => {
    const error = await failure((db) =>
      db.customer.findMany({ where: { ...PERSON, createdAt: "ontem" as unknown as Date } }),
    );
    expect(error.name).toBe("PrismaClientValidationError");
    expect(error.message).toBe("Invalid `prisma.customer.findMany()` invocation:");
    // O caminho até a linha com defeito continua lá.
    expect(error.stack).toContain("query-errors.test.ts");
    expect(inspect(error, { depth: Infinity })).not.toMatch(/Fulana|11999990000/);
  });

  it("quando o banco recusa a linha", async () => {
    const error = await failure((db) => db.customer.create({ data: { tenantId, ...PERSON } }));
    expect(error.message).toContain("customers_valid_phone");
    expect(inspect(error, { depth: Infinity })).not.toMatch(/Fulana|11999990000/);
  });
});

it("sem conexão livre no banco, pede para tentar de novo em vez de dar erro interno", async () => {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  // Mais do que a reserva de conexões aguenta: as que sobram desistem de esperar.
  const crowd = Array.from({ length: 30 }, () => withTenant(tenantId, () => released));
  const refusals: unknown[] = [];
  for (const attempt of crowd) attempt.catch((error: unknown) => refusals.push(error));

  await expect.poll(() => refusals.length, { timeout: 4_000 }).toBeGreaterThan(0);
  release();
  await Promise.allSettled(crowd);
  for (const error of refusals) expect(error).toBeInstanceOf(OverloadedError);
});
