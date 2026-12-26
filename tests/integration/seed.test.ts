import { beforeAll, describe, expect, it } from "vitest";
import { localDate } from "@/lib/time";
import { listConversations, readConversation } from "@/server/modules/conversations/inbox";
import { assertLocalDatabase, DEMO_LOGINS, DEMO_PASSWORD, seedDemo } from "../../prisma/seed";
import { adminDb, createBusiness } from "../support/fixtures";
import { attemptLogin } from "../support/http";

// Uma segunda-feira qualquer, de manhã: o seed não pode depender do dia em que roda.
const NOW = new Date("2027-03-01T13:00:00Z");
const demo = () => adminDb.tenant.findUniqueOrThrow({ where: { slug: "barbearia-do-largo" } });

beforeAll(async () => {
  await seedDemo(adminDb, NOW);
});

describe("negócio de exemplo", () => {
  it("tem 3 profissionais, 6 serviços e a agenda de hoje com os três", async () => {
    const { id: tenantId } = await demo();
    expect(await adminDb.professional.count({ where: { tenantId } })).toBe(3);
    expect(await adminDb.service.count({ where: { tenantId } })).toBe(6);

    const appointments = await adminDb.appointment.findMany({ where: { tenantId } });
    const today = appointments.filter(
      ({ startsAt }) => localDate(startsAt, "America/Sao_Paulo") === "2027-03-01",
    );
    expect(new Set(today.map(({ professionalId }) => professionalId)).size).toBe(3);
  });

  it("todo agendamento respeita turno, almoço, feriado e o que cada um sabe fazer", async () => {
    const { id: tenantId } = await demo();
    const broken = await adminDb.$queryRaw`
      WITH visits AS (
        SELECT a.*,
               extract(dow FROM a.starts_at AT TIME ZONE t.timezone) AS weekday,
               (a.starts_at AT TIME ZONE t.timezone)::date AS day,
               extract(epoch FROM (a.blocked_from AT TIME ZONE t.timezone)::time) / 60 AS from_minute,
               extract(epoch FROM (a.blocked_until AT TIME ZONE t.timezone)::time) / 60 AS until_minute
        FROM appointments a JOIN tenants t ON t.id = a.tenant_id
        WHERE a.tenant_id = ${tenantId}::uuid)
      SELECT v.id FROM visits v
      WHERE NOT EXISTS (
          SELECT 1 FROM professional_shifts s JOIN business_hours h ON h.tenant_id = s.tenant_id
          WHERE s.professional_id = v.professional_id
            AND s.weekday = v.weekday AND h.weekday = v.weekday
            AND v.from_minute >= greatest(s.start_minute, h.start_minute)
            AND v.until_minute <= least(s.end_minute, h.end_minute))
        OR EXISTS (
          SELECT 1 FROM professional_breaks b
          WHERE b.professional_id = v.professional_id AND b.weekday = v.weekday
            AND v.from_minute < b.end_minute AND v.until_minute > b.start_minute)
        OR EXISTS (
          SELECT 1 FROM business_closures c WHERE c.tenant_id = v.tenant_id AND c.date = v.day)
        OR NOT EXISTS (
          SELECT 1 FROM professional_services ps
          WHERE ps.professional_id = v.professional_id AND ps.service_id = v.service_id)`;
    expect(broken).toEqual([]);
  });

  it("funciona em qualquer dia do ano, inclusive domingo, feriado e virada de ano", async () => {
    for (const day of ["2026-12-24", "2026-12-25", "2026-12-31", "2027-01-01", "2027-02-28"]) {
      await seedDemo(adminDb, new Date(`${day}T14:00:00Z`));
      const { id: tenantId } = await demo();
      const appointments = await adminDb.appointment.findMany({ where: { tenantId } });
      const days = appointments.map(({ startsAt }) => localDate(startsAt, "America/Sao_Paulo"));
      expect(days, day).toContain(day);
    }
  });

  it("tem uma conversa em cada situação, e a que espera diz por quê e traz rascunho", async () => {
    const { id: tenantId } = await demo();
    const conversations = await listConversations(tenantId, { status: "waiting_human" });
    expect(conversations.map(({ category, priority }) => [category, priority])).toEqual([
      ["reclamacoes", "alta"],
      ["financeiro", "media"],
    ]);
    const urgent = await readConversation(tenantId, conversations[0]?.id ?? "");
    expect(urgent.handoffReason).toBe("sensitive");
    expect(urgent.draft?.text).toContain("Sentimos muito");
    for (const status of ["human", "automated", "closed"] as const) {
      expect(await listConversations(tenantId, { status }), status).toHaveLength(1);
    }
  });

  it("os logins do README funcionam", async () => {
    for (const email of Object.values(DEMO_LOGINS)) {
      expect((await attemptLogin(email, DEMO_PASSWORD)).status).toBe(204);
    }
  });

  it("rodar de novo recria o exemplo e não toca nos outros negócios", async () => {
    const other = await createBusiness();
    const before = await demo();
    await seedDemo(adminDb, NOW);

    expect((await demo()).id).not.toBe(before.id);
    expect(await adminDb.customer.count({ where: { tenantId: other.tenantId } })).toBe(1);
  });

  it("recusa banco que não seja da própria máquina: a senha é pública", () => {
    expect(() => assertLocalDatabase("postgresql://u:s@localhost:5432/agendaia")).not.toThrow();
    expect(() => assertLocalDatabase("postgresql://u:s@db.exemplo.com/agendaia")).toThrow();
  });
});
