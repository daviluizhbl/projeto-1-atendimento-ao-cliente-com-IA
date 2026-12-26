import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addMinutes, adminDb, appointmentData, createBusiness } from "../support/fixtures";

// As consultas de docs/RUNBOOK.md são coladas no meio de um incidente. Uma migration que mude uma
// coluna delas tem que falhar aqui, e não naquela hora.
const guide = readFileSync("docs/RUNBOOK.md", "utf8");
const blocks = [...guide.matchAll(/^ *```sql\n(.+?)^ *```/gms)].map(([, sql = ""]) => sql.trim());
/** O único que grava. Os outros só leem. */
const repair = blocks.find((sql) => sql.startsWith("ALTER TABLE")) ?? "";
const queries = blocks.filter((sql) => sql !== repair);
const protection = queries.find((query) => query.includes("AS protecao")) ?? "";

describe("consultas do runbook", () => {
  it("estão no guia", () => {
    expect(queries.length).toBeGreaterThan(5);
  });

  it.each(queries)("roda e só lê: %s", async (query) => {
    const attempt = adminDb.$transaction([
      adminDb.$executeRawUnsafe("SET TRANSACTION READ ONLY"),
      adminDb.$queryRawUnsafe(query),
      // Uma delas muda o fuso da sessão, e a conexão volta para os outros testes.
      adminDb.$executeRawUnsafe("SET TIME ZONE 'UTC'"),
    ]);
    await expect(attempt).resolves.toBeDefined();
  });

  it("as da fila mostram também o envio que falhou e ainda vai ser tentado", async () => {
    const { tenantId } = await createBusiness();
    const lastError = `meta_${randomInt(1e6, 1e9)}`;
    await adminDb.outboxEvent.create({
      data: {
        ...{ tenantId, type: "message.queued", payload: {}, dedupeKey: lastError },
        ...{ attempts: 3, lastError, availableAt: addMinutes(new Date(), 5) },
      },
    });
    const ofTheQueue = queries.filter((query) => query.includes("FROM outbox_events"));
    expect(ofTheQueue).toHaveLength(2);
    for (const query of ofTheQueue) {
      expect(await adminDb.$queryRawUnsafe(query)).toContainEqual(
        expect.objectContaining({ erro: lastError, tentativas: 3 }),
      );
    }
  });

  it("a que confere a proteção contra conflito a encontra", async () => {
    expect(await adminDb.$queryRawUnsafe(protection)).toEqual([
      { protecao: expect.stringContaining("EXCLUDE USING gist") as string },
    ]);
  });

  it("a que recria a proteção a deixa como era", async () => {
    const undo = new Error("desfaz");
    const attempt = adminDb.$transaction(async (db) => {
      const original = await db.$queryRawUnsafe(protection);
      await db.$executeRaw`ALTER TABLE appointments DROP CONSTRAINT appointments_no_double_booking`;
      expect(await db.$queryRawUnsafe(protection)).toEqual([]);
      await db.$executeRawUnsafe(repair);
      expect(await db.$queryRawUnsafe(protection)).toEqual(original);
      throw undo;
    });
    await expect(attempt).rejects.toBe(undo);
  });

  it("a que procura dois clientes no mesmo horário acha o conflito, e só ele", async () => {
    const overlaps = queries.find((query) => query.includes("AS outro_comeca")) ?? "";
    const business = await createBusiness();
    const startsAt = new Date("2027-03-01T18:00:00Z");
    const [first, next] = await adminDb.appointment.createManyAndReturn({
      data: [startsAt, addMinutes(startsAt, 30)].map((each) =>
        appointmentData(business, { startsAt: each }),
      ),
    });

    await adminDb.$transaction(async (db) => {
      // O banco não deixa gravar um conflito. Esta tabela esconde a de verdade, com os mesmos
      // dados e sem a proteção: é o que se veria se um dia ela sumisse.
      await db.$executeRaw`
        CREATE TEMP TABLE appointments ON COMMIT DROP AS
          SELECT * FROM public.appointments WHERE tenant_id = ${business.tenantId}::uuid`;
      expect(await db.$queryRawUnsafe(overlaps)).toEqual([]);

      await db.$executeRaw`
        UPDATE appointments SET blocked_from = blocked_from - interval '1 minute'
        WHERE id = ${next?.id}::uuid`;
      expect(await db.$queryRawUnsafe(overlaps)).toMatchObject([
        { slug: business.tenant.slug, um: first?.id, outro: next?.id },
      ]);
    });
  });
});
