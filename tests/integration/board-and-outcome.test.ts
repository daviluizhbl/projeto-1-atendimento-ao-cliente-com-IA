import { beforeEach, describe, expect, it } from "vitest";
import { POST as complete } from "@/app/api/appointments/[id]/complete/route";
import { POST as confirm } from "@/app/api/appointments/[id]/confirm/route";
import { POST as noShow } from "@/app/api/appointments/[id]/no-show/route";
import { GET as openings } from "@/app/api/appointments/[id]/openings/route";
import { GET as read } from "@/app/api/appointments/[id]/route";
import type { AppointmentStatus, MemberRole } from "@/generated/prisma/enums";
import { permissionsOf } from "@/server/modules/auth/permissions";
import type { Principal } from "@/server/modules/auth/principal";
import { loadBoard } from "@/server/modules/scheduling/board";
import { completeAppointment, markNoShow } from "@/server/modules/scheduling/outcome";
import { DAY, signIn, slot } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { allowed, at, bookFor, staffActor, storedEvents, THURSDAY } from "../support/scheduling";

let business: OpenBusinessFixture;
beforeEach(async () => {
  business = await createOpenBusiness({ professionals: 2 });
});

const stored = (id: string) => adminDb.appointment.findUniqueOrThrow({ where: { id } });

const place = (options: Parameters<typeof appointmentData>[1]) =>
  adminDb.appointment.create({ data: appointmentData(business, options) });

const change = (appointmentId: string) => ({
  tenantId: business.tenantId,
  appointmentId,
  actor: staffActor(),
  authorize: allowed,
});

const auditOf = async (entityId: string) =>
  (await adminDb.auditLog.findMany({ where: { entityId }, orderBy: { id: "asc" } })).map(
    ({ action }) => action,
  );

describe("como o atendimento terminou", () => {
  const AFTER = addMinutes(at("10:00"), 90);

  it.each<AppointmentStatus>(["pending_confirmation", "confirmed"])(
    "conclui um %s",
    async (status) => {
      const { id } = await place({ startsAt: at("10:00"), status });
      expect(await completeAppointment(change(id), AFTER)).toMatchObject({
        status: "completed",
        endsAt: at("10:30"),
      });
      expect(await auditOf(id)).toEqual(["completed"]);
      // Terminou na hora prevista: não abriu horário para ninguém.
      expect(await storedEvents(business.tenantId, "agenda.released")).toEqual([]);
    },
  );

  it("terminou antes: o que sobrou volta para a agenda e para a lista de espera", async () => {
    const startsAt = at("10:00");
    const { id } = await place({ startsAt, minutes: 60, bufferAfter: 10 });
    const endedAt = at("10:20");
    const now = at("10:25");
    await completeAppointment({ ...change(id), endedAt }, now);
    expect(await stored(id)).toMatchObject({
      status: "completed",
      endsAt: endedAt,
      // O tempo de arrumar continua valendo depois do novo fim.
      blockedUntil: at("10:30"),
    });
    const [released] = await storedEvents(business.tenantId, "agenda.released");
    expect(released?.payload).toEqual({
      professionalId: business.professional.id,
      from: at("10:30").toISOString(),
      until: at("11:10").toISOString(),
    });
    // E dá para encaixar alguém ali na mesma hora.
    const booked = await bookFor(
      business,
      {
        source: "panel",
        actor: staffActor(),
        professionalId: business.professional.id,
        startsAt: at("10:30"),
      },
      now,
    );
    expect(booked.startsAt).toEqual(at("10:30"));
  });

  it("um que já estava concluído ainda pode ser encurtado", async () => {
    const { id } = await place({ startsAt: at("10:00"), minutes: 60 });
    await completeAppointment(change(id), at("10:15"));
    expect((await stored(id)).endsAt).toEqual(at("11:00"));
    await completeAppointment({ ...change(id), endedAt: at("10:15") }, at("10:16"));
    expect((await stored(id)).endsAt).toEqual(at("10:15"));
    // Repetir não muda nada, nem escreve de novo na auditoria.
    await completeAppointment(change(id), at("10:20"));
    expect(await auditOf(id)).toEqual(["completed", "completed"]);
  });

  it("a hora do fim digitada errada se corrige, e o que ela tinha liberado volta", async () => {
    const { id } = await place({ startsAt: at("10:00"), bufferAfter: 10 });
    const finish = (end: string, now: string) =>
      completeAppointment({ ...change(id), endedAt: at(end) }, at(now));
    await finish("10:03", "10:31");
    expect((await stored(id)).blockedUntil).toEqual(at("10:13"));
    await finish("10:30", "10:32");
    expect(await stored(id)).toMatchObject({ endsAt: at("10:30"), blockedUntil: at("10:40") });
    // Passou da hora: o que vale é quando terminou de verdade.
    await finish("10:35", "10:36");
    expect(await stored(id)).toMatchObject({ endsAt: at("10:35"), blockedUntil: at("10:45") });
  });

  it("não estica o fim por cima de quem já ocupou o horário", async () => {
    const { id } = await place({ startsAt: at("10:00") });
    await completeAppointment({ ...change(id), endedAt: at("10:03") }, at("10:04"));
    await place({ startsAt: at("10:10") });
    const attempt = completeAppointment({ ...change(id), endedAt: at("10:20") }, at("10:21"));
    await expect(attempt).rejects.toMatchObject({ code: "slot_retaken" });
    expect((await stored(id)).endsAt).toEqual(at("10:03"));
  });

  it("cada vez que o horário volta a abrir, a lista de espera fica sabendo", async () => {
    const { id } = await place({ startsAt: at("10:00"), minutes: 60, bufferAfter: 10 });
    const now = at("10:10");
    await markNoShow(change(id), now);
    await completeAppointment(change(id), now);
    await markNoShow(change(id), now);
    expect(await storedEvents(business.tenantId, "agenda.released")).toHaveLength(2);

    const finish = (end: string) =>
      completeAppointment({ ...change(id), endedAt: at(end) }, at("10:30"));
    await finish("10:20");
    await finish("10:29");
    await finish("10:20");
    expect(await storedEvents(business.tenantId, "agenda.released")).toHaveLength(4);
  });

  it.each([
    ["antes de começar", "10:00", "10:20"],
    ["no futuro", "10:25", "10:20"],
  ])("recusa fim %s", async (_, end, now) => {
    const { id } = await place({ startsAt: at("10:00") });
    const attempt = completeAppointment({ ...change(id), endedAt: at(end) }, at(now));
    await expect(attempt).rejects.toMatchObject({
      fields: { endedAt: [expect.any(String)] },
    });
    expect((await stored(id)).status).toBe("confirmed");
  });

  it("falta devolve o horário inteiro, e dá para corrigir se a pessoa chegar", async () => {
    const { id } = await place({ startsAt: at("10:00"), bufferBefore: 5, bufferAfter: 5 });
    const now = at("10:10");
    expect(await markNoShow(change(id), now)).toMatchObject({ status: "no_show" });
    const [released] = await storedEvents(business.tenantId, "agenda.released");
    expect(released?.payload).toMatchObject({
      from: at("09:55").toISOString(),
      until: at("10:35").toISOString(),
    });
    await markNoShow(change(id), now);
    expect(await completeAppointment(change(id), now)).toMatchObject({ status: "completed" });
    expect(await auditOf(id)).toEqual(["no_show", "completed"]);
  });

  it("não corrige a falta por cima de quem já ocupou o horário", async () => {
    const { id } = await place({ startsAt: at("10:00") });
    await markNoShow(change(id), at("10:05"));
    await place({ startsAt: at("10:10") });
    await expect(completeAppointment(change(id), at("10:15"))).rejects.toMatchObject({
      code: "slot_retaken",
    });
    expect((await stored(id)).status).toBe("no_show");
  });

  it("não tem desfecho antes da hora, nem para o que foi cancelado", async () => {
    const { id } = await place({ startsAt: at("10:00") });
    for (const settle of [markNoShow, completeAppointment]) {
      await expect(settle(change(id), at("09:59"))).rejects.toMatchObject({ code: "not_started" });
    }
    const cancelled = await place({ startsAt: at("12:00"), status: "cancelled" });
    await expect(completeAppointment(change(cancelled.id), at("13:00"))).rejects.toMatchObject({
      code: "appointment_not_active",
    });
  });

  it("conclusão e falta ao mesmo tempo: uma espera a outra, e as duas ficam no histórico", async () => {
    const { id } = await place({ startsAt: at("10:00") });
    await Promise.all([completeAppointment(change(id), AFTER), markNoShow(change(id), AFTER)]);
    const history = await auditOf(id);
    expect(history.toSorted()).toEqual(["completed", "no_show"]);
    expect((await stored(id)).status).toBe(history.at(-1));
  });
});

describe("pela API", () => {
  it("cada um mexe só na sua agenda", async () => {
    const [mine, theirs] = business.team;
    const started = addMinutes(new Date(), -10);
    const own = await place({ startsAt: started, professionalId: mine?.id });
    const other = await place({ startsAt: started, professionalId: theirs?.id });
    const cookie = await signIn(business.tenantId, { role: "staff", professionalId: mine?.id });
    const attempt = (route: typeof read, id: string, body?: object) =>
      call(route, route === read ? "GET" : "POST", { cookie, params: { id }, body });

    expect((await attempt(read, own.id)).status).toBe(200);
    expect((await attempt(complete, own.id, { endedAt: null })).body.appointment.status).toBe(
      "completed",
    );
    expect((await attempt(noShow, own.id)).body.appointment.status).toBe("no_show");
    expect((await attempt(read, other.id)).status).toBe(403);
    expect((await attempt(complete, other.id, { endedAt: null })).status).toBe(403);
    expect((await attempt(noShow, other.id)).status).toBe(403);
    expect((await attempt(confirm, other.id)).status).toBe(403);
    expect((await stored(other.id)).status).toBe("confirmed");
  });

  it("confirma por quem avisou por telefone", async () => {
    const { id } = await place({ startsAt: at("10:00", DAY), status: "pending_confirmation" });
    const cookie = await signIn(business.tenantId);
    const answer = await call(confirm, "POST", { cookie, params: { id } });
    expect(answer.body.appointment.status).toBe("confirmed");
  });

  it("o telefone do cliente só vai para quem cuida do cadastro", async () => {
    const { id } = await place({ startsAt: at("10:00", DAY) });
    const params = { id };
    const owner = await signIn(business.tenantId);
    const { appointment } = (await call(read, "GET", { cookie: owner, params })).body;
    expect(appointment).toMatchObject({
      source: "panel",
      service: { name: "Corte" },
      customer: { name: "Cliente", phone: business.customer.phone },
    });
    const staff = await signIn(business.tenantId, { role: "staff", canViewAllSchedules: true });
    const seen = (await call(read, "GET", { cookie: staff, params })).body.appointment;
    const shown = { id: business.customer.id, name: "Cliente", wasErased: false };
    expect(seen.customer).toEqual({ ...shown, phone: null });
  });

  it("diz se há como avisar o cliente, sem contar por onde a quem não vê o telefone", async () => {
    const { tenantId, customer } = business;
    const { id } = await place({ startsAt: at("10:00", DAY) });
    const cookie = await signIn(tenantId, { role: "staff", canViewAllSchedules: true });
    const canNotify = async () =>
      (await call(read, "GET", { cookie, params: { id } })).body.appointment.canNotify;
    const reach = (data: { phone: string | null; whatsappUserId: string | null }) =>
      adminDb.customer.update({ where: { id: customer.id }, data });

    expect(await canNotify()).toBe(true);
    await reach({ phone: null, whatsappUserId: null });
    expect(await canNotify()).toBe(false);
    // Quem usa nome de usuário no WhatsApp conversa sem mostrar o telefone.
    await reach({ phone: null, whatsappUserId: "BR.1234" });
    expect(await canNotify()).toBe(true);
    await adminDb.messagingChannel.updateMany({ where: { tenantId }, data: { active: false } });
    expect(await canNotify()).toBe(false);
  });

  it("diz para onde dá para remarcar, contando o próprio horário como livre", async () => {
    const [mine, other] = business.team;
    const { id } = await place({ startsAt: at("10:00", DAY), professionalId: mine?.id });
    await place({ startsAt: at("11:00", DAY), professionalId: mine?.id });
    const cookie = await signIn(business.tenantId);
    const search = async (query: object = {}) => {
      const answer = await call(openings, "GET", {
        cookie,
        params: { id },
        query: { from: DAY, to: DAY, ...query },
      });
      return answer.body.openings as { startsAt: string; professionalIds: string[] }[];
    };
    const same = await search();
    const starts = same.map(({ startsAt }) => startsAt);
    // 10:15 invade o horário dele mesmo, que vai ficar livre. O das 10:00 não é mudança.
    expect(starts).toContain(slot("10:15"));
    expect(starts).not.toContain(slot("10:00"));
    expect(starts).not.toContain(slot("11:00"));
    expect(same.every(({ professionalIds }) => professionalIds.join() === mine?.id)).toBe(true);
    const others = (await search({ professionalId: other?.id })).map(({ startsAt }) => startsAt);
    expect(others).toContain(slot("11:00"));
    expect(others).toContain(slot("10:00"));
  });
});

describe("quadro da agenda", () => {
  const principal = (
    role: MemberRole = "owner",
    professionalId: string | null = null,
  ): Principal => ({
    tenantId: business.tenantId,
    membershipId: "irrelevante",
    role,
    professionalId,
    permissions: permissionsOf({ role, canViewAllSchedules: false }),
    user: { id: "u", name: "Pessoa", email: "pessoa@exemplo.test" },
    tenant: business.tenant,
  });
  const day = { from: THURSDAY, to: THURSDAY };

  it("diz quando cada um trabalha e quanto do dia já está tomado", async () => {
    const [rita, other] = business.team;
    await place({ startsAt: at("10:00"), minutes: 60, professionalId: rita?.id });
    await place({
      startsAt: at("14:00"),
      minutes: 60,
      status: "no_show",
      professionalId: rita?.id,
    });
    // Fora do expediente: não passa de 100%.
    await place({ startsAt: at("17:30"), minutes: 60, professionalId: rita?.id });
    await adminDb.timeBlock.create({
      data: {
        tenantId: business.tenantId,
        professionalId: rita?.id,
        startsAt: at("12:00"),
        endsAt: at("13:00"),
      },
    });
    const board = await loadBoard(principal(), day);
    expect(board.professionals.map(({ name }) => name)).toEqual(["Profissional 2", "Rita"]);
    const [free, busy] = board.professionals;
    expect(free).toMatchObject({
      id: other?.id,
      days: [
        {
          date: THURSDAY,
          working: [{ startsAt: at("09:00"), endsAt: at("18:00") }],
          availableMinutes: 540,
          bookedMinutes: 0,
        },
      ],
    });
    expect(busy?.days[0]).toMatchObject({ availableMinutes: 480, bookedMinutes: 90 });
    expect(board.appointments).toHaveLength(3);
    expect(board.blocks).toHaveLength(1);
  });

  it("dia fechado e folga não têm expediente", async () => {
    await adminDb.businessClosure.create({
      data: {
        tenantId: business.tenantId,
        date: new Date(THURSDAY),
        kind: "holiday",
        name: "Feriado",
      },
    });
    const board = await loadBoard(principal(), { from: THURSDAY, to: "2027-03-05" });
    for (const { days } of board.professionals) {
      expect(days.map(({ working }) => working.length)).toEqual([0, 1]);
      expect(days[0]).toMatchObject({ availableMinutes: 0, bookedMinutes: 0 });
    }
  });

  it("quem só vê a própria agenda recebe só ela, mesmo pedindo outra", async () => {
    const [mine, theirs] = business.team;
    await place({ startsAt: at("10:00"), professionalId: theirs?.id });
    const own = await place({ startsAt: at("10:00"), professionalId: mine?.id });
    const board = await loadBoard(principal("staff", mine?.id), day, theirs?.id);
    expect(board.professionals.map(({ id }) => id)).toEqual([mine?.id]);
    expect(board.appointments.map(({ id }) => id)).toEqual([own.id]);

    expect(await loadBoard(principal("staff"), day)).toEqual({
      professionals: [],
      appointments: [],
      blocks: [],
    });
  });

  it("quem saiu da equipe só aparece enquanto tiver algo marcado", async () => {
    const [, gone] = business.team;
    await adminDb.professional.update({ where: { id: gone?.id }, data: { active: false } });
    expect((await loadBoard(principal(), day)).professionals).toHaveLength(1);
    await place({ startsAt: at("10:00"), professionalId: gone?.id });
    const { professionals } = await loadBoard(principal(), day);
    expect(professionals).toHaveLength(2);
    expect(professionals.find(({ id }) => id === gone?.id)).toMatchObject({
      active: false,
      days: [{ working: [], availableMinutes: 0 }],
    });
  });
});
