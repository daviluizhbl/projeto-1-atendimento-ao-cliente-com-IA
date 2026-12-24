import { describe, expect, it } from "vitest";
import {
  createTimeBlock,
  deleteTimeBlock,
  listTimeBlocks,
} from "@/server/modules/scheduling/time-blocks";
import {
  getWeeklySchedule,
  replaceWeeklySchedule,
} from "@/server/modules/scheduling/weekly-schedule";
import { SlotUnavailableError } from "@/server/modules/scheduling/errors";
import { NotFoundError } from "@/server/platform/errors";
import {
  addMinutes,
  adminDb,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import {
  allowed,
  at,
  bookFor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
  THURSDAY,
} from "../support/scheduling";

const block = (
  { tenantId, professional }: OpenBusinessFixture,
  overrides: { professionalId?: string | null; startsAt?: Date; endsAt?: Date } = {},
  key = newRequest(),
) =>
  createTimeBlock(
    {
      tenantId,
      actor: staffActor(),
      professionalId: professional.id,
      startsAt: at("10:00"),
      endsAt: at("12:00"),
      reason: "Consulta da Ana",
      ...overrides,
    },
    key,
    NOW,
  );

describe("bloqueio de agenda", () => {
  it("impede novos agendamentos e aponta os que já estavam lá, sem mexer neles", async () => {
    const business = await createOpenBusiness();
    const before = await bookFor(business, { startsAt: at("09:45") });
    const inside = await bookFor(business, { startsAt: at("11:00") });
    await bookFor(business, { startsAt: at("12:00") });

    const { affected } = await block(business);
    expect(affected.map(({ id }) => id)).toEqual([before.id, inside.id]);
    await expect(bookFor(business, { startsAt: at("10:30") })).rejects.toThrow(
      SlotUnavailableError,
    );
    const stored = await storedAppointments(business.tenantId);
    expect(stored.map(({ status }) => status)).toEqual(["confirmed", "confirmed", "confirmed"]);
  });

  it("aponta também quem só tem o preparo ou a limpeza dentro dele", async () => {
    const service = { bufferBeforeMinutes: 10, bufferAfterMinutes: 10 };
    const business = await createOpenBusiness({ service });
    const actor = staffActor();
    const cleaning = await bookFor(business, { actor, startsAt: at("09:30") });
    const preparing = await bookFor(business, { actor, startsAt: at("12:00") });
    await bookFor(business, { actor, startsAt: at("13:00") });

    const { affected } = await block(business);
    expect(affected.map(({ id }) => id)).toEqual([cleaning.id, preparing.id]);
  });

  it("clique repetido cria um bloqueio só", async () => {
    const business = await createOpenBusiness();
    const key = newRequest();
    const clicks = await Promise.all([1, 2, 3].map(() => block(business, {}, key)));
    expect(new Set(clicks.map(({ block: { id } }) => id)).size).toBe(1);
    expect(await adminDb.timeBlock.count({ where: { tenantId: business.tenantId } })).toBe(1);
  });

  it("sem profissional, vale para o negócio inteiro", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const [, second] = business.team;
    const booked = await bookFor(business, { professionalId: second?.id });
    const { affected } = await block(business, { professionalId: null });
    expect(affected).toMatchObject([{ id: booked.id, professionalId: second?.id }]);
    await expect(bookFor(business, { startsAt: at("11:00") })).rejects.toThrow(
      SlotUnavailableError,
    );
  });

  it("disputando com um agendamento, ou ele é recusado ou aparece entre os atingidos", async () => {
    const business = await createOpenBusiness();
    for (let round = 0; round < 12; round++) {
      const startsAt = addMinutes(at("09:00"), round * 30);
      const [booked, { affected }] = await Promise.all([
        bookFor(business, { startsAt }).then(
          ({ id }) => [id],
          () => [],
        ),
        block(business, { startsAt, endsAt: addMinutes(startsAt, 30) }),
      ]);
      expect(
        affected.map(({ id }) => id),
        `rodada ${round}`,
      ).toEqual(booked);
    }
  });

  it("removido, reabre o horário e avisa a lista de espera de cada profissional", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const { tenantId, team } = business;
    const { block: created } = await block(business, { professionalId: null });
    await Promise.allSettled([
      deleteTimeBlock(tenantId, created.id, staffActor(), allowed, NOW),
      deleteTimeBlock(tenantId, created.id, staffActor(), allowed, NOW),
    ]);

    await bookFor(business, { startsAt: at("10:30") });
    const events = await storedEvents(tenantId, "agenda.released");
    const released = { from: at("10:00").toISOString(), until: at("12:00").toISOString() };
    expect(events.map(({ payload }) => payload)).toEqual(
      expect.arrayContaining(team.map(({ id }) => ({ professionalId: id, ...released }))),
    );
    expect(events).toHaveLength(2);
    const audit = await adminDb.auditLog.findMany({
      where: { tenantId, entityType: "time_block" },
      orderBy: { id: "asc" },
    });
    expect(audit.map(({ action }) => action)).toEqual(["created", "deleted"]);
    // O motivo é texto livre: não vai para a auditoria.
    expect(JSON.stringify(audit)).not.toContain("Ana");
  });

  it("não existe para profissional ou bloqueio de fora do negócio", async () => {
    const [mine, other] = [await createOpenBusiness(), await createOpenBusiness()];
    const { block: theirs } = await block(other);
    await expect(block(mine, { professionalId: other.professional.id })).rejects.toThrow(
      NotFoundError,
    );
    await expect(
      deleteTimeBlock(mine.tenantId, theirs.id, staffActor(), allowed, NOW),
    ).rejects.toThrow(NotFoundError);
    const day = { start: at("00:00"), end: at("24:00") };
    expect(await listTimeBlocks(mine.tenantId, day, null)).toEqual([]);
    expect(await listTimeBlocks(other.tenantId, day, null)).toEqual([theirs]);
  });
});

describe("turnos e pausas da semana", () => {
  const everyDay = (startMinute: number, endMinute: number) =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute, endMinute }));

  it("trocados, valem para o próximo agendamento e apontam quem ficou de fora", async () => {
    const business = await createOpenBusiness();
    const { tenantId, professional } = business;
    const inBreak = await bookFor(business, { startsAt: at("12:15") });
    const tooLate = await bookFor(business, { startsAt: at("16:45") });
    await bookFor(business, { startsAt: at("14:00") });

    const schedule = {
      shifts: everyDay(600, 1020),
      breaks: everyDay(720, 780).map((pause) => ({ ...pause, label: "Fisioterapia" })),
    };
    const result = await replaceWeeklySchedule(
      tenantId,
      professional.id,
      schedule,
      staffActor(),
      NOW,
    );
    expect(result.schedule).toEqual(schedule);
    expect(await getWeeklySchedule(tenantId, professional.id)).toEqual(schedule);
    expect(result.affected.map(({ id }) => id)).toEqual([inBreak.id, tooLate.id]);

    for (const clock of ["09:00", "12:45", "16:45"]) {
      await expect(bookFor(business, { startsAt: at(clock) })).rejects.toThrow(
        SlotUnavailableError,
      );
    }
    await bookFor(business, { startsAt: at("10:00") });

    const [event] = await storedEvents(tenantId, "agenda.released");
    expect(event?.payload).toMatchObject({ professionalId: professional.id });
    const [audit] = await adminDb.auditLog.findMany({
      where: { tenantId, action: "schedule_changed" },
    });
    expect(audit).toMatchObject({ entityType: "professional", entityId: professional.id });
    expect(JSON.stringify(audit)).not.toContain("Fisioterapia");
  });

  it("disputando com um agendamento, ou ele é recusado ou aparece entre os atingidos", async () => {
    const business = await createOpenBusiness();
    const { tenantId, professional } = business;
    const allDay = { shifts: everyDay(540, 1080), breaks: [] };
    const mornings = { shifts: everyDay(540, 720), breaks: [] };
    const replace = (schedule: typeof allDay) =>
      replaceWeeklySchedule(tenantId, professional.id, schedule, staffActor(), NOW);

    let accepted = 0;
    for (let round = 0; round < 8; round++) {
      const startsAt = addMinutes(at("13:00"), round * 30);
      const [booked, { affected }] = await Promise.all([
        bookFor(business, { startsAt }).then(
          ({ id }) => id,
          () => null,
        ),
        replace(mornings),
      ]);
      const listed = affected.some(({ startsAt: at }) => at.getTime() === startsAt.getTime());
      expect(listed, `rodada ${round}`).toBe(booked !== null);
      if (booked) accepted++;
      await replace(allDay);
    }
    expect(await storedAppointments(tenantId)).toHaveLength(accepted);
  });

  it("não existem para profissional de fora do negócio", async () => {
    const [mine, other] = [await createOpenBusiness(), await createOpenBusiness()];
    const theirs = other.professional.id;
    await expect(getWeeklySchedule(mine.tenantId, theirs)).rejects.toThrow(NotFoundError);
    await expect(
      replaceWeeklySchedule(mine.tenantId, theirs, { shifts: [], breaks: [] }, staffActor(), NOW),
    ).rejects.toThrow(NotFoundError);
    expect((await getWeeklySchedule(other.tenantId, theirs)).shifts).toHaveLength(7);
    await bookFor(other, { startsAt: at("10:00", THURSDAY) });
  });
});
