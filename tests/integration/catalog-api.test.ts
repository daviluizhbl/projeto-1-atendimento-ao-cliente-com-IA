import { beforeEach, describe, expect, it } from "vitest";
import { POST as book } from "@/app/api/appointments/route";
import { PATCH as saveProfessional } from "@/app/api/professionals/[id]/route";
import { POST as addProfessional } from "@/app/api/professionals/route";
import { PATCH as saveService } from "@/app/api/services/[id]/route";
import { POST as addService } from "@/app/api/services/route";
import { listProfessionals } from "@/server/modules/catalog/professionals";
import { listServices } from "@/server/modules/catalog/services";
import { DAY, signIn, slot } from "../support/api";
import {
  adminDb,
  appointmentData,
  createMember,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { untilQueuedFor } from "../support/locks";
import { at, storedEvents } from "../support/scheduling";

let business: OpenBusinessFixture;
let cookie: string;
beforeEach(async () => {
  business = await createOpenBusiness({ professionals: 2 });
  cookie = await signIn(business.tenantId, { role: "admin" });
});

const team = () => business.team.map(({ id }) => id);

const serviceBody = (extra: object = {}) => ({
  name: "Barba",
  description: "",
  durationMinutes: 20,
  priceCents: 35_00,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 5,
  minAdvanceMinutes: 60,
  maxAdvanceDays: 30,
  active: true,
  professionalIds: [business.professional.id],
  ...extra,
});

const saveCut = (changes: object) =>
  call(saveService, "PATCH", { cookie, params: { id: business.service.id }, body: changes });

const bookAt = (clock: string, extra: object = {}) =>
  call(book, "POST", {
    cookie,
    body: {
      serviceId: business.service.id,
      startsAt: slot(clock),
      customerId: business.customer.id,
      ...extra,
    },
  });

const auditOf = (entityId: string) =>
  adminDb.auditLog.findMany({ where: { entityId }, orderBy: { id: "asc" } });

/** De quem são as agendas em que a lista de espera foi avisada para procurar. */
const releasedAgendas = async () => {
  const events = await storedEvents(business.tenantId, "agenda.released");
  return events.map(({ payload }) => (payload as { professionalId: string }).professionalId);
};

/** Faz a mudança chegar no meio de um agendamento com a Rita, que ainda não terminou. */
async function whileSomeoneBooks(change: () => ReturnType<typeof call>) {
  const { professional } = business;
  const { answer } = await adminDb.$transaction(async (db) => {
    await db.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
    const answer = change();
    await untilQueuedFor(professional.id);
    await db.appointment.create({
      data: appointmentData(business, { startsAt: at("16:00", DAY) }),
    });
    // Embrulhada, para a transação não esperar por quem espera por ela.
    return { answer };
  });
  return answer;
}

describe("serviços", () => {
  it("cria com quem executa, e já dá para marcar", async () => {
    const { status, body } = await call(addService, "POST", { cookie, body: serviceBody() });
    expect(status).toBe(201);
    expect(body.service).toEqual({ ...serviceBody(), id: expect.any(String), description: null });

    const booked = await bookAt("10:00", { serviceId: body.service.id });
    expect(booked.body.appointment).toMatchObject({
      priceCents: 35_00,
      endsAt: slot("10:20"),
      professional: { name: "Rita" },
    });
    // Nome e descrição são texto livre: não vão para a auditoria.
    const [created] = await auditOf(body.service.id);
    expect(created).toMatchObject({ action: "created", after: { priceCents: 35_00 } });
    expect(JSON.stringify(created?.after)).not.toContain("Barba");
  });

  it("clique duplo cria um só", async () => {
    const same = { cookie, key: "clique-duplo", body: serviceBody() };
    const [first, second] = await Promise.all([
      call(addService, "POST", same),
      call(addService, "POST", same),
    ]);
    expect(second.body.service.id).toBe(first.body.service.id);
    expect(await listServices(business.tenantId)).toHaveLength(2);
  });

  it("nome repetido é erro do campo, ao criar e ao mudar", async () => {
    const repeated = { ...serviceBody(), name: "Corte" };
    const created = await call(addService, "POST", { cookie, body: repeated });
    expect(created).toMatchObject({
      status: 422,
      body: { error: { fields: { name: ["Já existe um serviço com este nome."] } } },
    });
    const { id } = (await call(addService, "POST", { cookie, body: serviceBody() })).body.service;
    const renamed = await call(saveService, "PATCH", {
      cookie,
      params: { id },
      body: { name: "Corte" },
    });
    expect(renamed.status).toBe(422);
  });

  it.each([
    ["sem nome", { name: "  " }, "name"],
    ["de graça ao contrário", { priceCents: -1 }, "priceCents"],
    ["sem duração", { durationMinutes: 0 }, "durationMinutes"],
    ["com preço quebrado", { priceCents: 10.5 }, "priceCents"],
    ["para daqui a dois anos", { maxAdvanceDays: 730 }, "maxAdvanceDays"],
  ])("recusa %s, dizendo o campo", async (_, wrong, field) => {
    const { status, body } = await call(addService, "POST", { cookie, body: serviceBody(wrong) });
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual([field]);
  });

  it("mudar preço e duração não mexe no que já está marcado", async () => {
    const { appointment } = (await bookAt("10:00")).body;
    const { status, body } = await saveCut({ priceCents: 90_00, durationMinutes: 60 });
    expect(status).toBe(200);
    expect(body).toMatchObject({ service: { priceCents: 90_00 }, affected: [] });
    expect(
      await adminDb.appointment.findUniqueOrThrow({ where: { id: appointment.id } }),
    ).toMatchObject({ priceCents: 50_00, endsAt: at("10:30", DAY) });
  });

  it("o que não veio fica como está, inclusive quem outra tela ligou nesse meio tempo", async () => {
    const [before] = await listServices(business.tenantId);
    const { body: newcomer } = await call(addProfessional, "POST", {
      cookie,
      body: { name: "Bia", active: true, serviceIds: [business.service.id] },
    });
    const { body } = await saveCut({ priceCents: 90_00 });
    expect(body.service).toEqual({
      ...before,
      priceCents: 90_00,
      professionalIds: expect.arrayContaining([...team(), newcomer.professional.id]),
    });
    expect(body.service.professionalIds).toHaveLength(3);
  });

  it("salvar sem ter mudado nada não é erro nem muda nada", async () => {
    const [before] = await listServices(business.tenantId);
    expect(await saveCut({})).toMatchObject({ status: 200, body: { affected: [] } });
    expect(await listServices(business.tenantId)).toEqual([before]);
  });

  it("duas telas ligando gente ao mesmo tempo: ficam todos", async () => {
    const [rita, other] = team();
    await adminDb.professionalService.deleteMany({ where: { tenantId: business.tenantId } });
    const answers = await Promise.all([
      saveCut({ professionals: { add: [rita], remove: [] } }),
      call(saveProfessional, "PATCH", {
        cookie,
        params: { id: other ?? "" },
        body: { services: { add: [business.service.id], remove: [] } },
      }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const [cut] = await listServices(business.tenantId);
    expect(cut?.professionalIds.toSorted()).toEqual(team().sort());
  });

  it("ligar quem já faz e desligar quem não fazia não é erro", async () => {
    const [rita, other] = team();
    await saveCut({ professionals: { add: [], remove: [other] } });
    const { status, body } = await saveCut({ professionals: { add: [rita], remove: [other] } });
    expect(status).toBe(200);
    expect(body.service.professionalIds).toEqual([rita]);
  });

  it("quem deixa de executar aparece com o que já tinha marcado", async () => {
    const [rita, other] = team();
    const { appointment } = (await bookAt("10:00", { professionalId: rita })).body;
    await bookAt("10:00", { professionalId: other });
    const { body } = await saveCut({ professionals: { add: [], remove: [rita] } });
    expect(body.affected).toMatchObject([
      { id: appointment.id, customerName: "Cliente", serviceName: "Corte", professionalId: rita },
    ]);
  });

  it("desativar tira do catálogo e devolve tudo o que estava marcado", async () => {
    await bookAt("10:00", { professionalId: team()[0] });
    await bookAt("10:00", { professionalId: team()[1] });
    const { body } = await saveCut({ active: false });
    expect(body.affected).toHaveLength(2);
    expect((await bookAt("15:00")).body.error.code).toBe("service_unavailable");
  });

  it("avisa a lista de espera de que pode ter aberto horário", async () => {
    await saveCut({ durationMinutes: 20 });
    expect((await releasedAgendas()).sort()).toEqual(team().sort());
  });

  it("quem já estava marcando termina antes, e aparece na lista", async () => {
    const { body } = await whileSomeoneBooks(() =>
      saveCut({ professionals: { add: [], remove: [team()[0]] } }),
    );
    expect(body.affected).toMatchObject([{ professionalId: business.professional.id }]);
  });

  it("quem marca enquanto o serviço muda é atendido com o que vale depois", async () => {
    const { tenantId, service, professional } = business;
    const booking = await adminDb.$transaction(async (db) => {
      await db.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      const answer = bookAt("10:00", { professionalId: professional.id });
      await untilQueuedFor(professional.id);
      await db.professionalService.deleteMany({
        where: { tenantId, serviceId: service.id, professionalId: professional.id },
      });
      return { answer };
    });
    expect((await booking.answer).status).toBe(404);
  });

  it("quem passa a executar durante a espera não é escolhido: a agenda dele não está travada", async () => {
    const { tenantId, service, professional } = business;
    const link = { tenantId, serviceId: service.id, professionalId: team()[1] ?? "" };
    await adminDb.professionalService.deleteMany({ where: link });
    const booking = await adminDb.$transaction(async (db) => {
      await db.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      const answer = bookAt("10:00");
      await untilQueuedFor(professional.id);
      await db.professionalService.create({ data: link });
      await db.appointment.create({
        data: appointmentData(business, { startsAt: at("10:00", DAY) }),
      });
      return { answer };
    });
    const { status, body } = await booking.answer;
    expect({ status, code: body.error.code }).toEqual({ status: 409, code: "slot_unavailable" });
    expect((await bookAt("10:00")).body.appointment.professional.id).toBe(link.professionalId);
  });
});

describe("profissionais", () => {
  const saveRita = (changes: object = {}) =>
    call(saveProfessional, "PATCH", {
      cookie,
      params: { id: business.professional.id },
      body: changes,
    });

  it("quem entra já atende no horário do negócio", async () => {
    const { status, body } = await call(addProfessional, "POST", {
      cookie,
      body: { name: "Bia", active: true, serviceIds: [business.service.id] },
    });
    expect(status).toBe(201);
    expect(body.professional).toEqual({
      id: expect.any(String),
      name: "Bia",
      active: true,
      serviceIds: [business.service.id],
      hasLogin: false,
    });
    const booked = await bookAt("10:00", { professionalId: body.professional.id });
    expect(booked.status).toBe(201);
  });

  it("deixar de fazer um serviço mostra o que ficou marcado", async () => {
    const { appointment } = (await bookAt("10:00", { professionalId: team()[0] })).body;
    expect((await saveRita({ name: "Rita Dias" })).body).toMatchObject({
      professional: { name: "Rita Dias" },
      affected: [],
    });
    const remove = [business.service.id];
    const { professional, affected } = (await saveRita({ services: { add: [], remove } })).body;
    expect(professional).toMatchObject({ name: "Rita Dias", active: true, serviceIds: [] });
    expect(affected).toMatchObject([{ id: appointment.id }]);
  });

  it("quem já estava marcando com ele termina antes, e aparece na lista", async () => {
    const { body } = await whileSomeoneBooks(() => saveRita({ active: false }));
    expect(body.affected).toMatchObject([{ professionalId: business.professional.id }]);
  });

  it("gente nova ou voltando avisa a lista de espera", async () => {
    const newcomer = { name: "Bia", active: true, serviceIds: [business.service.id] };
    const { body } = await call(addProfessional, "POST", { cookie, body: newcomer });
    expect(await releasedAgendas()).toEqual([body.professional.id]);
    await saveRita();
    expect(await releasedAgendas()).toHaveLength(2);
    expect(await releasedAgendas()).toContain(business.professional.id);
  });

  it("quem sai da equipe não recebe mais horário, e a agenda dele aparece", async () => {
    const { appointment } = (await bookAt("10:00", { professionalId: team()[0] })).body;
    const { body } = await saveRita({ active: false });
    expect(body.affected).toMatchObject([{ id: appointment.id }]);
    expect((await bookAt("11:00", { professionalId: team()[0] })).status).toBe(404);
    expect((await bookAt("11:00")).body.appointment.professional.id).toBe(team()[1]);
  });

  it("a lista diz quem entra no painel, e deixa os que saíram no fim", async () => {
    const { tenantId, professional } = business;
    await createMember(tenantId, { role: "staff", professionalId: professional.id });
    await adminDb.professional.update({ where: { id: team()[1] }, data: { active: false } });
    expect(await listProfessionals(tenantId)).toMatchObject([
      { name: "Rita", active: true, hasLogin: true },
      { name: "Profissional 2", active: false, hasLogin: false },
    ]);
  });
});

it("quem só atende não mexe no cadastro", async () => {
  const staff = await signIn(business.tenantId, {
    role: "staff",
    professionalId: business.professional.id,
  });
  const id = business.service.id;
  const answers = await Promise.all([
    call(addService, "POST", { cookie: staff, body: serviceBody() }),
    call(saveService, "PATCH", { cookie: staff, params: { id }, body: {} }),
    call(addProfessional, "POST", { cookie: staff, body: {} }),
    call(saveProfessional, "PATCH", { cookie: staff, params: { id }, body: {} }),
  ]);
  expect(answers.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
});
