import { describe, expect, it } from "vitest";
import { ServiceUnavailableError } from "@/server/modules/catalog/service-offer";
import { receiveMessage } from "@/server/modules/conversations/receive";
import type { Contact } from "@/server/modules/messaging/provider";
import { processEvent, type Processing } from "@/server/modules/outbox/process-event";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { SlotUnavailableError } from "@/server/modules/scheduling/errors";
import { createTimeBlock, deleteTimeBlock } from "@/server/modules/scheduling/time-blocks";
import {
  AlreadyWaitingError,
  CustomerUnreachableError,
  OfferClosedError,
  SlotsAvailableError,
  TooManyWaitsError,
  WaitlistEntryClosedError,
} from "@/server/modules/scheduling/waitlist/errors";
import { expireEntry } from "@/server/modules/scheduling/waitlist/entries";
import { joinWaitlist, type WaitlistRequest } from "@/server/modules/scheduling/waitlist/join";
import { leaveWaitlist } from "@/server/modules/scheduling/waitlist/leave";
import { listWaitlist } from "@/server/modules/scheduling/waitlist/list-waitlist";
import {
  acceptOffer,
  declineOffer,
  expireOffer,
} from "@/server/modules/scheduling/waitlist/offers";
import { searchAgain } from "@/server/modules/scheduling/waitlist/search-again";
import { withTenant } from "@/server/platform/db";
import { NotFoundError, ValidationError } from "@/server/platform/errors";
import {
  addMinutes,
  adminDb,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { untilBlocking, untilQueuedFor } from "../support/locks";
import { handlers, processEvents, recordingProvider } from "../support/outbox";
import {
  allowed,
  at,
  bookFor,
  customerActor,
  newRequest,
  NOW,
  staffActor,
  storedAppointments,
  storedEvents,
} from "../support/scheduling";

type Wait = Partial<WaitlistRequest>;

/** O pedido de quem quer ser atendido na quinta entre 10:00 e 11:00, salvo indicação. */
const waitFor = ({ tenantId, service, customer }: OpenBusinessFixture, overrides: Wait = {}) => ({
  tenantId,
  actor: customerActor(),
  serviceId: service.id,
  professionalId: null,
  from: at("10:00"),
  until: at("11:00"),
  customer: { id: customer.id },
  ...overrides,
});

const join = (business: OpenBusinessFixture, overrides: Wait = {}, now = NOW) =>
  joinWaitlist(waitFor(business, overrides), newRequest(), now);

/** Outra pessoa entrando na mesma lista. */
async function joinSomeoneElse(business: OpenBusinessFixture, overrides: Wait = {}) {
  const customer = await createCustomer(business.tenantId);
  return { customer, entryId: await join(business, { customer, ...overrides }) };
}

/** Negócio sem nenhum horário livre na quinta das 10:00 às 11:00. */
async function createFullBusiness(options: Parameters<typeof createOpenBusiness>[0] = {}) {
  const business = await createOpenBusiness(options);
  const { block } = await createTimeBlock(
    {
      tenantId: business.tenantId,
      actor: staffActor(),
      professionalId: null,
      startsAt: at("10:00"),
      endsAt: at("11:00"),
      reason: null,
    },
    newRequest(),
    NOW,
  );
  /** Libera a hora inteira e faz o worker trabalhar. */
  const reopen = async (now = NOW, processing: Partial<Processing> = {}) => {
    await deleteTimeBlock(business.tenantId, block.id, staffActor(), allowed, now);
    return processEvents(business.tenantId, now, processing);
  };
  return { ...business, reopen };
}

const entryOf = (id: string) =>
  adminDb.waitlistEntry.findUniqueOrThrow({
    where: { id },
    include: { offers: { orderBy: { id: "asc" } } },
  });

const write = ({ channel }: OpenBusinessFixture, from: Contact, text: string, now = NOW) => {
  const message = { externalId: `wamid.${text}`, from, profileName: null, quotedId: null, text };
  return receiveMessage(channel, { ...message, sentAt: now }, now);
};

/** A Meta manda juntos o telefone do cliente e o ID que estava em outro cadastro. */
const mergeWith = (whatsappUserId: string, business: OpenBusinessFixture) =>
  write(business, { phone: business.customer.phone, whatsappUserId }, "Oi");

/** A oferta que a pessoa ainda pode responder. */
async function pendingOfferOf(entryId: string) {
  const { offers } = await entryOf(entryId);
  const offer = offers.find(({ status }) => status === "pending");
  if (!offer) throw new Error("Sem oferta pendente.");
  return offer;
}

const accept = (tenantId: string, offerId: string, now = NOW, key = newRequest()) =>
  acceptOffer(
    {
      tenantId,
      offerId,
      actor: customerActor(),
      authorize: allowed,
      source: "public_page",
    },
    key,
    now,
  );

const decline = (tenantId: string, offerId: string, now = NOW) =>
  declineOffer({ tenantId, offerId, actor: customerActor(), authorize: allowed }, now);

const leave = (tenantId: string, entryId: string, now = NOW) =>
  leaveWaitlist({ tenantId, entryId, actor: customerActor(), authorize: allowed }, now);

describe("entrar na lista de espera", () => {
  it("só espera quem não tem o que marcar: havendo horário livre, ele é mostrado", async () => {
    const business = await createOpenBusiness();
    await bookFor(business, { startsAt: at("10:00") });
    const refusal = await join(business).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SlotsAvailableError);
    expect((refusal as SlotsAvailableError).alternatives).toEqual([
      { startsAt: at("10:30"), professionalIds: [business.professional.id] },
    ]);
  });

  it("registra a janela, a partir de agora, e quando desistir", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer, service } = business;
    await adminDb.businessHour.deleteMany({ where: { tenantId } });
    const until = at("18:00");
    const id = await join(business, { from: addMinutes(NOW, -600), until });

    expect(await entryOf(id)).toMatchObject({
      status: "waiting",
      customerId: customer.id,
      serviceId: service.id,
      professionalId: null,
      earliestAt: NOW,
      latestAt: until,
    });
    expect(await storedEvents(tenantId, "waitlist.entry_expired")).toMatchObject([
      { payload: { entryId: id }, availableAt: until },
    ]);
    expect(await adminDb.auditLog.findMany({ where: { tenantId, entityId: id } })).toMatchObject([
      { action: "joined", actorType: "customer", actorId: customer.id },
    ]);
  });

  it.each([
    ["menor que o serviço", { until: at("10:29") }],
    ["já encerrada", { from: addMinutes(NOW, -120), until: addMinutes(NOW, -60) }],
    ["de mais de 31 dias", { until: at("10:01", "2027-04-04") }],
    [
      "além do que se pode marcar",
      { from: at("10:00", "2027-04-20"), until: at("11:00", "2027-05-04") },
    ],
  ])("recusa janela %s", async (_, window) => {
    const business = await createFullBusiness({ service: { maxAdvanceDays: 60 } });
    await expect(join(business, window)).rejects.toThrow(ValidationError);
  });

  it("recusa quem não tem como ser avisado e serviço que o profissional não faz", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const unreachable = await createCustomer(tenantId, { phone: null });
    await expect(join(business, { customer: unreachable })).rejects.toThrow(
      CustomerUnreachableError,
    );
    const outsider = await adminDb.professional.create({ data: { tenantId, name: "Outra" } });
    await expect(join(business, { professionalId: outsider.id })).rejects.toThrow(
      ServiceUnavailableError,
    );
    expect(await listWaitlist(tenantId, {}, NOW)).toEqual([]);
  });

  it("a mesma pessoa não espera duas vezes pelo mesmo serviço no mesmo período", async () => {
    const business = await createFullBusiness();
    const attempts = await Promise.allSettled([1, 2, 3, 4].map(() => join(business)));
    const refused = attempts.filter((attempt) => attempt.status === "rejected");
    expect(refused).toHaveLength(3);
    for (const { reason } of refused) expect(reason).toBeInstanceOf(AlreadyWaitingError);
    expect(await adminDb.waitlistEntry.count({ where: { tenantId: business.tenantId } })).toBe(1);
  });

  it("nem pedindo ao mesmo tempo por profissionais diferentes", async () => {
    const business = await createFullBusiness({ professionals: 4 });
    const attempts = await Promise.allSettled(
      business.team.map(({ id }) => join(business, { professionalId: id })),
    );
    expect(attempts.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  });

  it("entrar enquanto dois cadastros viram um não trava nenhum dos dois", async () => {
    const business = await createFullBusiness();
    const { tenantId, customer } = business;
    const whatsappUserId = "BR.1";
    const { id } = await createCustomer(tenantId, { phone: null, whatsappUserId });
    await bookFor(business, { startsAt: at("15:00"), customer: { id } });

    const both: Promise<unknown>[] = [];
    await adminDb.$transaction(async (tx) => {
      // Quem junta os cadastros para aqui, já com os dois na mão.
      await tx.$executeRaw`SELECT 1 FROM appointments WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      for (const start of [() => mergeWith(whatsappUserId, business), () => join(business)]) {
        both.push(start());
        await untilBlocking(tx, both.length);
      }
    });
    const outcomes = await Promise.allSettled(both);
    expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await adminDb.waitlistEntry.findFirst({ where: { tenantId } })).toMatchObject({
      customerId: customer.id,
    });
  });

  it("cinco esperas abertas por cliente, mas a equipe pode pôr mais", async () => {
    const business = await createFullBusiness();
    const { tenantId, customer, service } = business;
    await adminDb.waitlistEntry.createMany({
      data: ["2027-03-10", "2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14"].map((date) => ({
        tenantId,
        customerId: customer.id,
        serviceId: service.id,
        earliestAt: at("10:00", date),
        latestAt: at("11:00", date),
      })),
    });
    await expect(join(business)).rejects.toThrow(TooManyWaitsError);
    await join(business, { actor: staffActor() });

    await adminDb.waitlistEntry.updateMany({ where: { tenantId }, data: { status: "cancelled" } });
    await join(business);
  });

  it("repetir o pedido com a mesma chave devolve a mesma espera", async () => {
    const business = await createFullBusiness();
    const key = newRequest();
    const twice = await Promise.all([
      joinWaitlist(waitFor(business), key, NOW),
      joinWaitlist(waitFor(business), key, NOW),
    ]);
    expect(new Set(twice).size).toBe(1);
  });
});

describe("horário liberado", () => {
  it("vai para quem chegou primeiro, com aviso e prazo para responder", async () => {
    const business = await createOpenBusiness();
    const { tenantId, professional, service, customer } = business;
    const booked = await bookFor(business);
    await bookFor(business, { startsAt: at("10:30") });
    const first = await join(business);
    const second = await joinSomeoneElse(business);

    await cancelAppointment(
      { tenantId, appointmentId: booked.id, actor: customerActor(), authorize: allowed },
      NOW,
    );
    const messages = await processEvents(tenantId);

    const offer = await pendingOfferOf(first);
    expect(offer).toMatchObject({
      professionalId: professional.id,
      startsAt: at("10:00"),
      endsAt: at("10:30"),
      expiresAt: addMinutes(NOW, 30),
    });
    expect(messages).toEqual([
      {
        from: business.channel.externalId,
        to: { phone: customer.phone, whatsappUserId: null },
        idempotencyKey: expect.any(String),
        content: {
          kind: "waitlist_offer",
          businessName: "Negócio de teste",
          timezone: "America/Sao_Paulo",
          serviceName: service.name,
          professionalName: professional.name,
          startsAt: at("10:00"),
          expiresAt: offer.expiresAt,
          priceCents: service.priceCents,
        },
      },
    ]);
    expect(await entryOf(first)).toMatchObject({ status: "offered" });
    expect(await entryOf(second.entryId)).toMatchObject({ status: "waiting", offers: [] });
    expect(await listWaitlist(tenantId, { customerId: customer.id }, NOW)).toMatchObject([
      { id: first, status: "offered", offer: { id: offer.id, startsAt: at("10:00") } },
    ]);
  });

  it("um horário longo atende várias pessoas, sem oferecer o mesmo pedaço a duas", async () => {
    // Com 15 minutos de limpeza depois, cabem dois atendimentos entre 10:00 e 11:30.
    const business = await createFullBusiness({ service: { bufferAfterMinutes: 15 } });
    const others = { until: at("11:30") };
    await bookFor(business, { startsAt: at("11:30") });
    await adminDb.timeBlock.updateMany({
      where: { tenantId: business.tenantId },
      data: { endsAt: at("11:30") },
    });
    const first = await join(business, others);
    const second = await joinSomeoneElse(business, others);
    const third = await joinSomeoneElse(business, others);

    expect(await business.reopen()).toHaveLength(2);
    expect(await pendingOfferOf(first)).toMatchObject({ startsAt: at("10:00") });
    expect(await pendingOfferOf(second.entryId)).toMatchObject({ startsAt: at("10:45") });
    expect(await entryOf(third.entryId)).toMatchObject({ status: "waiting", offers: [] });
  });

  it("procurando para várias pessoas ao mesmo tempo, não vai a duas", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const waiting: string[] = [];
    while (waiting.length < 5) {
      waiting.push((await joinSomeoneElse(business, { until: at("10:30") })).entryId);
    }
    await adminDb.timeBlock.deleteMany({ where: { tenantId } });
    await Promise.all(
      waiting.map((entryId) =>
        withTenant(tenantId, (db) => searchAgain(db, tenantId, entryId, NOW)),
      ),
    );
    expect(await adminDb.waitlistOffer.count({ where: { tenantId } })).toBe(1);
  });

  it("alcança quem estava entrando na lista no instante em que ele foi liberado", async () => {
    const business = await createOpenBusiness();
    const { tenantId, customer, professional } = business;
    const rival = await createCustomer(tenantId);
    const { id: appointmentId } = await bookFor(business, { customer: rival });

    let joining: Promise<string> | undefined;
    let working: Promise<unknown> | undefined;
    await adminDb.$transaction(async (tx) => {
      // Quem entra já viu a agenda cheia e para aqui, antes de gravar a espera.
      await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${customer.id}::uuid FOR UPDATE`;
      joining = join(business, { until: at("10:30") });
      await untilBlocking(tx);

      const actor = customerActor();
      await cancelAppointment({ tenantId, appointmentId, actor, authorize: allowed }, NOW);
      working = processEvents(tenantId);
      await Promise.race([working, untilQueuedFor(professional.id)]);
    });
    await working;
    expect(await pendingOfferOf((await joining) ?? "")).toMatchObject({ startsAt: at("10:00") });
  });

  it("só é oferecido a quem ele serve", async () => {
    const business = await createFullBusiness({ professionals: 2 });
    const { tenantId, team } = business;
    const [first, second] = team;
    const longService = await adminDb.service.create({
      data: { tenantId, name: "Coloração", durationMinutes: 90, priceCents: 200_00 },
    });
    await adminDb.professionalService.create({
      data: { tenantId, professionalId: first?.id ?? "", serviceId: longService.id },
    });
    await adminDb.timeBlock.createMany({
      data: [at("09:00"), at("11:00")].map((startsAt) => ({
        tenantId,
        professionalId: first?.id,
        startsAt,
        endsAt: addMinutes(startsAt, 60),
      })),
    });

    const long = await joinSomeoneElse(business, { serviceId: longService.id, until: at("12:00") });
    const withSecond = await joinSomeoneElse(business, { professionalId: second?.id });
    const withFirst = await joinSomeoneElse(business, { professionalId: first?.id });
    await business.reopen();

    expect(await entryOf(long.entryId)).toMatchObject({ status: "waiting" });
    expect(await pendingOfferOf(withSecond.entryId)).toMatchObject({ professionalId: second?.id });
    expect(await pendingOfferOf(withFirst.entryId)).toMatchObject({ professionalId: first?.id });
  });

  it("perto da hora, o prazo termina quando já não dá para marcar", async () => {
    const business = await createFullBusiness({ service: { minAdvanceMinutes: 60 } });
    const entryId = await join(business);
    await business.reopen(at("08:40"));
    expect(await pendingOfferOf(entryId)).toMatchObject({
      startsAt: at("10:00"),
      expiresAt: at("09:00"),
    });
  });

  it("não é oferecido se não der tempo de responder", async () => {
    const business = await createFullBusiness({ service: { minAdvanceMinutes: 60 } });
    const entryId = await join(business);
    await business.reopen(at("08:56"));
    expect(await pendingOfferOf(entryId)).toMatchObject({ startsAt: at("10:15") });
  });

  it("negócio suspenso não oferece nada", async () => {
    const business = await createFullBusiness();
    const entryId = await join(business);
    await adminDb.tenant.update({
      where: { id: business.tenantId },
      data: { status: "suspended" },
    });
    expect(await business.reopen()).toEqual([]);
    expect(await entryOf(entryId)).toMatchObject({ status: "waiting", offers: [] });
  });
});

describe("responder à oferta", () => {
  /** Uma pessoa com 10:00 oferecido, e a seguinte da fila, a quem só esse horário serve. */
  async function createOffer() {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const entryId = await join(business);
    const next = await joinSomeoneElse(business, { until: at("10:30") });
    await business.reopen();
    const offer = await pendingOfferOf(entryId);
    return { business, tenantId, entryId, offer, nextId: next.entryId };
  }

  it("aceitar marca o horário e encerra a espera, uma vez só", async () => {
    const { business, tenantId, entryId, offer } = await createOffer();
    const key = newRequest();
    const attempts = await Promise.all([1, 2, 3].map(() => accept(tenantId, offer.id, NOW, key)));

    expect(new Set(attempts.map(({ id }) => id)).size).toBe(1);
    expect(await storedAppointments(tenantId)).toMatchObject([
      {
        customerId: business.customer.id,
        professionalId: offer.professionalId,
        startsAt: offer.startsAt,
        status: "confirmed",
      },
    ]);
    expect(await entryOf(entryId)).toMatchObject({
      status: "booked",
      offers: [{ status: "accepted" }],
    });
    await expect(accept(tenantId, offer.id)).rejects.toThrow(OfferClosedError);
    await expect(decline(tenantId, offer.id)).rejects.toThrow(OfferClosedError);
    await expect(leave(tenantId, entryId)).rejects.toThrow(WaitlistEntryClosedError);
  });

  it.each<[string, (offer: { id: string; tenantId: string; expiresAt: Date }) => unknown]>([
    ["já foi respondida", ({ tenantId, id }) => accept(tenantId, id)],
    [
      "venceu",
      ({ id }) => adminDb.waitlistOffer.update({ where: { id }, data: { expiresAt: NOW } }),
    ],
    [
      "é de um negócio suspenso",
      ({ tenantId: id }) => adminDb.tenant.update({ where: { id }, data: { status: "suspended" } }),
    ],
  ])("o aviso que ficou para trás não sai se a oferta %s", async (_, change) => {
    const { tenantId, offer } = await createOffer();
    await change(offer);
    const event = await adminDb.outboxEvent.update({
      where: { tenantId_dedupeKey: { tenantId, dedupeKey: `waitlist.offered:${offer.id}` } },
      data: { status: "pending", attempts: 0, availableAt: NOW },
    });
    const { sent, resolveProvider } = recordingProvider();
    await processEvent(event, { handlers, resolveProvider, clock: () => NOW });
    expect(sent).toEqual([]);
    const { status } = await adminDb.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(status).toBe("done");
  });

  it("aceita mesmo que a duração do serviço tenha mudado depois da oferta", async () => {
    const { business, tenantId, entryId, offer } = await createOffer();
    await adminDb.service.update({
      where: { id: business.service.id },
      data: { durationMinutes: 90 },
    });
    expect(await accept(tenantId, offer.id)).toMatchObject({ endsAt: at("11:30") });
    expect(await entryOf(entryId)).toMatchObject({ status: "booked" });
  });

  it("se alguém marcou antes, mostra alternativas e a pessoa volta para a lista", async () => {
    const { business, tenantId, entryId, offer } = await createOffer();
    const rival = await createCustomer(tenantId);
    await bookFor(business, { customer: rival });

    const refusal = await accept(tenantId, offer.id).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SlotUnavailableError);
    expect((refusal as SlotUnavailableError).alternatives).toHaveLength(5);
    expect(await entryOf(entryId)).toMatchObject({
      status: "waiting",
      offers: [{ status: "lost" }],
    });

    // Ainda havia 10:30 livre dentro da janela: a busca recomeça e ela recebe outra oferta.
    await processEvents(tenantId);
    expect(await pendingOfferOf(entryId)).toMatchObject({ startsAt: at("10:30") });
  });

  it("quem disse sim e perdeu a disputa recebe o mesmo horário, se ele abrir de novo", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const entryId = await join(business, { until: at("10:30") });
    await business.reopen();
    const offer = await pendingOfferOf(entryId);
    const rival = await createCustomer(tenantId);
    const { id: appointmentId } = await bookFor(business, { customer: rival });
    await expect(accept(tenantId, offer.id)).rejects.toThrow(SlotUnavailableError);
    await processEvents(tenantId);
    expect(await entryOf(entryId)).toMatchObject({
      status: "waiting",
      offers: [{ status: "lost" }],
    });

    const actor = customerActor();
    await cancelAppointment({ tenantId, appointmentId, actor, authorize: allowed }, NOW);
    await processEvents(tenantId);
    expect(await pendingOfferOf(entryId)).toMatchObject({ startsAt: at("10:00") });
  });

  it("disputando com um agendamento, exatamente um fica com o horário", async () => {
    for (let round = 0; round < 8; round++) {
      const { business, tenantId, entryId, offer } = await createOffer();
      const rival = await createCustomer(tenantId);
      const contenders = [
        () => accept(tenantId, offer.id),
        () => bookFor(business, { customer: rival }),
      ];
      if (round % 2 === 1) contenders.reverse();
      const outcomes = await Promise.allSettled(contenders.map((contend) => contend()));

      expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      const [winner, ...others] = await storedAppointments(tenantId);
      expect(others).toEqual([]);
      expect((await entryOf(entryId)).status).toBe(
        winner?.customerId === rival.id ? "waiting" : "booked",
      );
    }
  });

  it("dois aceites ao mesmo tempo marcam um horário só", async () => {
    const { tenantId, offer } = await createOffer();
    const attempts = await Promise.allSettled([1, 2, 3].map(() => accept(tenantId, offer.id)));
    const refused = attempts.filter((attempt) => attempt.status === "rejected");
    expect(refused).toHaveLength(2);
    for (const { reason } of refused) expect(reason).toBeInstanceOf(OfferClosedError);
    expect(await storedAppointments(tenantId)).toHaveLength(1);
  });

  it("aceitar e recusar ao mesmo tempo: vale a primeira resposta", async () => {
    const { tenantId, entryId, offer } = await createOffer();
    const answers: Promise<unknown>[] = [];
    await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
      for (const answer of [accept, decline]) {
        const answering = answer(tenantId, offer.id);
        answering.catch(() => undefined);
        answers.push(answering);
        await untilBlocking(tx, answers.length);
      }
    });
    const [accepted, declined] = answers;
    await expect(declined).rejects.toThrow(OfferClosedError);
    expect(await accepted).toMatchObject({ startsAt: offer.startsAt });
    expect(await entryOf(entryId)).toMatchObject({
      status: "booked",
      offers: [{ status: "accepted" }],
    });
  });

  it("aceitar enquanto o worker distribui ofertas na mesma agenda não trava nenhum dos dois", async () => {
    const { tenantId, entryId, offer } = await createOffer();
    let accepting: ReturnType<typeof accept> | undefined;
    await adminDb.$transaction(async (tx) => {
      // O worker trava a agenda e, depois, as esperas: quem aceita precisa seguir a ordem.
      await tx.$executeRaw`SELECT app.lock_agenda(${offer.professionalId}::uuid)`;
      accepting = accept(tenantId, offer.id);
      accepting.catch(() => undefined);
      await untilBlocking(tx);
      await tx.$executeRaw`SELECT 1 FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
    });
    expect(await accepting).toMatchObject({ startsAt: offer.startsAt, status: "confirmed" });
  });

  it.each(["quem aceita chega antes", "quem junta chega antes"])(
    "aceitar enquanto dois cadastros viram um, e %s: marca para o que ficou, sem travar",
    async (order) => {
      const business = await createFullBusiness();
      const { tenantId, customer } = business;
      const whatsappUserId = "BR.1";
      const other = await createCustomer(tenantId, { phone: null, whatsappUserId });
      const entryId = await join(business, { customer: { id: other.id } });
      await business.reopen();
      const offer = await pendingOfferOf(entryId);
      const merge = () => mergeWith(whatsappUserId, business);
      const answer = () => accept(tenantId, offer.id);

      const both: Promise<unknown>[] = [];
      await adminDb.$transaction(async (tx) => {
        // O primeiro para aqui, já com o cadastro na mão, e o segundo espera por ele.
        const isAnswerFirst = order === "quem aceita chega antes";
        await (isAnswerFirst
          ? tx.$executeRaw`SELECT 1 FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`
          : tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`);
        for (const start of isAnswerFirst ? [answer, merge] : [merge, answer]) {
          both.push(start());
          await untilBlocking(tx, both.length);
        }
      });
      const outcomes = await Promise.allSettled(both);
      expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await entryOf(entryId)).toMatchObject({ customerId: customer.id, status: "booked" });
      expect(await storedAppointments(tenantId)).toMatchObject([{ customerId: customer.id }]);
    },
  );

  it("aceitar assim que os dois viram um não trava quem já tem o cadastro que ficou", async () => {
    const business = await createFullBusiness();
    const { tenantId, customer } = business;
    const whatsappUserId = "BR.1";
    const other = await createCustomer(tenantId, { phone: null, whatsappUserId });
    const entryId = await join(business, { customer: { id: other.id } });
    await business.reopen();
    const offer = await pendingOfferOf(entryId);

    const all = await adminDb.$transaction(async (tx) => {
      // Quem junta para aqui, já com os dois cadastros na mão.
      await tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const merging = mergeWith(whatsappUserId, business);
      await untilBlocking(tx);
      const accepting = accept(tenantId, offer.id);
      await untilBlocking(tx, 2);
      // Na ordem de quem grava um PARAR: o cadastro e, depois, a espera.
      const stopping = adminDb.$transaction(async (next) => {
        await next.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
        await next.$executeRaw`
          SELECT 1 FROM customers WHERE id = ${customer.id}::uuid FOR NO KEY UPDATE`;
        await untilBlocking(next);
        await next.$executeRaw`
          SELECT 1 FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
      });
      await untilBlocking(tx, 3);
      return [merging, accepting, stopping];
    });
    await Promise.all(all);
    expect(await entryOf(entryId)).toMatchObject({ customerId: customer.id, status: "booked" });
    expect(await storedAppointments(tenantId)).toMatchObject([{ customerId: customer.id }]);
  });

  it("recusar enquanto dois cadastros viram um também não trava nenhum dos dois", async () => {
    const business = await createFullBusiness();
    const { tenantId, customer } = business;
    const whatsappUserId = "BR.1";
    const other = await createCustomer(tenantId, { phone: null, whatsappUserId });
    const entryId = await join(business, { customer: { id: other.id } });
    await business.reopen();
    const { id: offerId } = await pendingOfferOf(entryId);
    const now = addMinutes(NOW, 1);
    await write(business, { phone: null, whatsappUserId }, "não", now);

    const { merging, working } = await adminDb.$transaction(async (tx) => {
      // Quem recusa para aqui, com a espera na mão e a resposta por gravar na conversa.
      await tx.$executeRaw`SELECT 1 FROM waitlist_offers WHERE id = ${offerId}::uuid FOR UPDATE`;
      const working = processEvents(tenantId, now);
      await untilBlocking(tx);
      const merging = mergeWith(whatsappUserId, business).catch((error: unknown) => error);
      await untilBlocking(tx, 2);
      return { merging, working };
    });
    expect(await merging).toBeUndefined();
    expect(JSON.stringify(await working)).toContain("Você continua na lista de espera.");
    // Recusou as 10:00, e a busca seguinte já oferece as 10:30.
    expect(await entryOf(entryId)).toMatchObject({
      customerId: customer.id,
      offers: [{ status: "declined" }, { status: "pending", startsAt: at("10:30") }],
    });
  });

  it("anotar o aviso da vaga enquanto a pessoa sai da lista não trava nenhum dos dois", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const whatsappUserId = "BR.1";
    // O outro cadastro dela pediu para não receber avisos: juntar os dois a tira da lista.
    await createCustomer(tenantId, { phone: null, whatsappUserId, optedOutAt: NOW });
    const entryId = await join(business);
    const send = () => Promise.reject(new Error("a conexão caiu"));
    await business.reopen(NOW, { resolveProvider: () => ({ name: "fake", send }) });

    const both: Promise<unknown>[] = [];
    await adminDb.$transaction(async (tx) => {
      // Quem junta para aqui, já com os dois cadastros na mão.
      await tx.$executeRaw`SELECT 1 FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
      const merge = () => mergeWith(whatsappUserId, business);
      for (const start of [merge, () => processEvents(tenantId, addMinutes(NOW, 1))]) {
        both.push(start());
        await untilBlocking(tx, both.length);
      }
    });
    const outcomes = await Promise.allSettled(both);
    expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await entryOf(entryId)).toMatchObject({ status: "cancelled" });
    expect(await storedEvents(tenantId, "waitlist.offered")).toMatchObject([
      { status: "done", attempts: 2 },
    ]);
  });

  it("recusar passa ao próximo, e quem recusou não recebe de novo nada que se sobreponha", async () => {
    const { tenantId, entryId, offer, nextId } = await createOffer();
    expect(offer).toMatchObject({ startsAt: at("10:00") });
    expect(await entryOf(nextId)).toMatchObject({ status: "waiting", offers: [] });

    await decline(tenantId, offer.id);
    await processEvents(tenantId);
    expect(await pendingOfferOf(nextId)).toMatchObject({ startsAt: at("10:00") });
    const { offers } = await entryOf(entryId);
    expect(offers).toMatchObject([
      { startsAt: at("10:00"), status: "declined" },
      { startsAt: at("10:30"), status: "pending" },
    ]);
  });

  it("sem resposta até o prazo, vai para o próximo e não pode mais ser aceita", async () => {
    const { tenantId, entryId, offer, nextId } = await createOffer();
    await expect(accept(tenantId, offer.id, offer.expiresAt)).rejects.toThrow(OfferClosedError);

    await processEvents(tenantId, addMinutes(offer.expiresAt, -1));
    expect(await entryOf(nextId)).toMatchObject({ status: "waiting" });
    await processEvents(tenantId, offer.expiresAt);
    expect(await pendingOfferOf(nextId)).toMatchObject({ startsAt: at("10:00") });
    expect((await entryOf(entryId)).offers[0]).toMatchObject({ status: "expired" });
  });

  it("quem não quis um horário não o recebe de novo por outro serviço", async () => {
    const business = await createFullBusiness();
    const { tenantId, professional } = business;
    const beard = await adminDb.service.create({
      data: { tenantId, name: "Barba", durationMinutes: 30, priceCents: 30_00 },
    });
    await adminDb.professionalService.create({
      data: { tenantId, professionalId: professional.id, serviceId: beard.id },
    });
    const window = { until: at("10:30") };
    const haircut = await join(business, window);
    const trim = await join(business, { ...window, serviceId: beard.id });
    const next = await joinSomeoneElse(business, window);
    await business.reopen();

    await decline(tenantId, (await pendingOfferOf(haircut)).id);
    await processEvents(tenantId);
    expect(await entryOf(trim)).toMatchObject({ status: "waiting", offers: [] });
    expect(await pendingOfferOf(next.entryId)).toMatchObject({ startsAt: at("10:00") });
  });

  it.each([
    ["o negócio estava sem canal", false, {}],
    [
      "o provedor estava fora",
      true,
      {
        resolveProvider: () => {
          throw new Error("provedor fora");
        },
      },
    ],
  ])("se o aviso não saiu porque %s, ninguém recusou nada", async (_, active, failing) => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const setChannel = (on: boolean) =>
      adminDb.messagingChannel.updateMany({ where: { tenantId }, data: { active: on } });
    const window = { until: at("10:30") };
    const first = await join(business, window);
    const { entryId: second } = await joinSomeoneElse(business, window);

    await setChannel(active);
    let now = NOW;
    await business.reopen(now, failing);
    // Quem não soube da oferta passa a vez aos outros, e nem por isso sai da lista.
    for (const holder of [first, second, first, second, first, second, first, second]) {
      expect(await pendingOfferOf(holder)).toMatchObject({ notifiedAt: null });
      now = addMinutes(now, 30);
      await processEvents(tenantId, now, failing);
    }

    await setChannel(true);
    now = addMinutes(now, 30);
    expect(await processEvents(tenantId, now)).toMatchObject([
      { content: { kind: "waitlist_offer", startsAt: at("10:00") } },
    ]);
    expect(await pendingOfferOf(second)).toMatchObject({ notifiedAt: now });
  });

  it("quem não foi avisado não passa na frente, nem na busca feita só para ele", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const window = { until: at("10:30") };
    const first = await join(business, window);
    const { entryId: second } = await joinSomeoneElse(business, window);
    await adminDb.messagingChannel.deleteMany({ where: { tenantId } });
    await business.reopen();

    // As duas buscas nascem juntas, e a que é só desta pessoa pode ser processada antes.
    const { id, expiresAt } = await pendingOfferOf(first);
    await withTenant(tenantId, async (db) => {
      await expireOffer(db, tenantId, id, expiresAt);
      await searchAgain(db, tenantId, first, expiresAt);
    });
    await processEvents(tenantId, expiresAt);
    expect(await entryOf(first)).toMatchObject({ status: "waiting" });
    expect(await pendingOfferOf(second)).toMatchObject({ startsAt: at("10:00") });
  });

  /** Uma pessoa com quatro horários possíveis, todos livres, que ainda não respondeu. */
  async function createSilent() {
    const business = await createFullBusiness({ service: { durationMinutes: 15 } });
    const { tenantId } = business;
    const entryId = await join(business);
    await business.reopen();
    /** Deixa a oferta atual vencer e devolve o que já foi oferecido. */
    const ignore = async () => {
      const { expiresAt: now } = await pendingOfferOf(entryId);
      const messages = await processEvents(tenantId, now);
      const { status, offers } = await entryOf(entryId);
      return { now, messages, status, offers: offers.map((offer) => offer.status) };
    };
    return { tenantId, entryId, ignore };
  }

  it("três avisos seguidos sem resposta encerram a espera", async () => {
    const { ignore } = await createSilent();
    expect(await ignore()).toMatchObject({ status: "offered", offers: ["expired", "pending"] });
    await ignore();
    expect(await ignore()).toMatchObject({
      status: "expired",
      offers: ["expired", "expired", "expired"],
      messages: [],
    });
  });

  it("quem responde que não quer continua na lista, e a contagem recomeça", async () => {
    const { tenantId, entryId, ignore } = await createSilent();
    await ignore();
    const { now } = await ignore();
    await decline(tenantId, (await pendingOfferOf(entryId)).id, now);
    await processEvents(tenantId, now);
    expect(await ignore()).toMatchObject({
      status: "waiting",
      offers: ["expired", "expired", "declined", "expired"],
    });
  });

  it("três silêncios não tiram da lista quem acabou de responder", async () => {
    const { tenantId, entryId, ignore } = await createSilent();
    const setNotice = (id: string, notifiedAt: Date | null) =>
      adminDb.waitlistOffer.update({ where: { id }, data: { notifiedAt } });
    await ignore();
    await ignore();

    // O terceiro aviso só foi anotado depois do prazo; a quarta oferta não teve aviso.
    const third = await pendingOfferOf(entryId);
    await setNotice(third.id, null);
    const { now } = await ignore();
    await setNotice(third.id, now);
    const fourth = await pendingOfferOf(entryId);
    await setNotice(fourth.id, null);

    await decline(tenantId, fourth.id, now);
    expect(await entryOf(entryId)).toMatchObject({ status: "waiting" });
  });

  it("a oferta de outra pessoa ou de outro negócio não existe", async () => {
    const { tenantId, entryId, offer } = await createOffer();
    const other = await createOpenBusiness();
    await expect(accept(other.tenantId, offer.id)).rejects.toThrow(NotFoundError);
    await expect(decline(other.tenantId, offer.id)).rejects.toThrow(NotFoundError);
    await expect(leave(other.tenantId, entryId)).rejects.toThrow(NotFoundError);

    const authorize = () => {
      throw new NotFoundError();
    };
    const intruder = { tenantId, offerId: offer.id, actor: customerActor(), authorize };
    await expect(
      acceptOffer({ ...intruder, source: "public_page" }, newRequest(), NOW),
    ).rejects.toThrow(NotFoundError);
    await expect(declineOffer(intruder, NOW)).rejects.toThrow(NotFoundError);
    expect(await entryOf(entryId)).toMatchObject({ status: "offered" });
    expect(await listWaitlist(other.tenantId, {}, NOW)).toEqual([]);
  });
});

describe("deixar de esperar", () => {
  it("sair devolve o horário oferecido ao próximo, e sair de novo não é erro", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const window = { until: at("10:30") };
    const first = await join(business, window);
    const second = await joinSomeoneElse(business, window);
    await business.reopen();

    await leave(tenantId, first);
    await leave(tenantId, first);
    await processEvents(tenantId);
    expect(await entryOf(first)).toMatchObject({
      status: "cancelled",
      offers: [{ status: "declined" }],
    });
    expect(await pendingOfferOf(second.entryId)).toMatchObject({ startsAt: at("10:00") });
  });

  it("quem sai e volta começa do zero: o que recusou antes pode ser oferecido", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const window = { until: at("10:30") };
    const before = await join(business, window);
    await business.reopen();
    await decline(tenantId, (await pendingOfferOf(before)).id);
    await leave(tenantId, before);

    const rival = await createCustomer(tenantId);
    const { id: appointmentId } = await bookFor(business, { customer: rival });
    const again = await join(business, window);
    const actor = customerActor();
    await cancelAppointment({ tenantId, appointmentId, actor, authorize: allowed }, NOW);
    await processEvents(tenantId);
    expect(await pendingOfferOf(again)).toMatchObject({ startsAt: at("10:00") });
  });

  it("quem marca por conta própria um horário que servia não espera mais", async () => {
    const business = await createFullBusiness();
    const first = await join(business);
    const second = await joinSomeoneElse(business);
    await business.reopen();
    expect(await pendingOfferOf(second.entryId)).toMatchObject({ startsAt: at("10:30") });

    await bookFor(business, { startsAt: at("10:15") });
    expect(await entryOf(first)).toMatchObject({
      status: "booked",
      offers: [{ status: "declined" }],
    });
    expect(await entryOf(second.entryId)).toMatchObject({ status: "offered" });
  });

  it("marcar com um profissional não encerra a espera por outro", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const { tenantId, team } = business;
    const [wanted, other] = team;
    const { id: blockId } = await adminDb.timeBlock.create({
      data: { tenantId, professionalId: wanted?.id, startsAt: at("10:00"), endsAt: at("11:00") },
    });
    const picky = await join(business, { professionalId: wanted?.id });
    await bookFor(business, { professionalId: other?.id });
    expect(await entryOf(picky)).toMatchObject({ status: "waiting" });

    await deleteTimeBlock(tenantId, blockId, staffActor(), allowed, NOW);
    await processEvents(tenantId);
    expect(await pendingOfferOf(picky)).toMatchObject({ professionalId: wanted?.id });
    await bookFor(business, { startsAt: at("10:30"), professionalId: wanted?.id });
    expect(await entryOf(picky)).toMatchObject({ status: "booked" });
  });

  it("a espera termina com a janela, mesmo com uma oferta ainda aberta", async () => {
    const business = await createFullBusiness();
    const { tenantId } = business;
    const [entryId, forgotten] = [await join(business), await joinSomeoneElse(business)];
    await business.reopen();

    // Os dois prazos podem ser processados fora de ordem: aqui o da espera chega antes.
    const until = at("11:00");
    await withTenant(tenantId, (db) => expireEntry(db, tenantId, entryId, until));
    expect(await entryOf(entryId)).toMatchObject({
      status: "expired",
      offers: [{ status: "expired" }],
    });

    await processEvents(tenantId, until);
    expect(await entryOf(forgotten.entryId)).toMatchObject({ status: "expired" });
    const unfinished = { tenantId, status: { not: "done" as const } };
    expect(await adminDb.outboxEvent.count({ where: unfinished })).toBe(0);
  });
});
