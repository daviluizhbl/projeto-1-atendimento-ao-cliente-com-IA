import { expect, it, vi } from "vitest";
import type { Actor } from "@/server/modules/audit/record-audit";
import { lockConversation } from "@/server/modules/conversations/open-conversation";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { lockAppointment } from "@/server/modules/scheduling/appointments";
import { confirmAttendance } from "@/server/modules/scheduling/attendance";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { rescheduleAppointment } from "@/server/modules/scheduling/reschedule";
import { lockEntry } from "@/server/modules/scheduling/waitlist/entries";
import { leaveWaitlist } from "@/server/modules/scheduling/waitlist/leave";
import { acceptOffer, declineOffer } from "@/server/modules/scheduling/waitlist/offers";
import { withTenant } from "@/server/platform/db";
import { StaleLockError } from "@/server/platform/db/errors";
import { OverloadedError } from "@/server/platform/errors";
import {
  addMinutes,
  adminDb,
  createBusiness,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { untilBlocking } from "../support/locks";
import { at, bookFor, customerActor, newRequest, NOW } from "../support/scheduling";

// Dois cadastros da mesma pessoa viram um quando a Meta manda juntos o telefone e o ID dela. Quem ia
// mexer em algo do que some espera, e o banco lhe entrega justamente a trava dele. Pedir a do outro
// depois, já com a linha na mão, é fora da ordem: duas transações podem travar uma à outra.

const WHATSAPP_USER_ID = "BR.777";

const bookedBy = async (business: OpenBusinessFixture, id: string): Promise<string> =>
  (await bookFor(business, { customer: { id } })).id;

async function waitingFor({ tenantId, service }: OpenBusinessFixture, customerId: string) {
  const window = { earliestAt: at("10:00"), latestAt: at("11:00") };
  const data = { tenantId, customerId, serviceId: service.id, ...window };
  return (await adminDb.waitlistEntry.create({ data })).id;
}

async function talkingTo({ tenantId, channel }: OpenBusinessFixture, customerId: string) {
  const data = { tenantId, customerId, channelId: channel.id };
  return (await adminDb.conversation.create({ data })).id;
}

async function offeredTo(business: OpenBusinessFixture, customerId: string) {
  const { tenantId, professional } = business;
  const entryId = await waitingFor(business, customerId);
  await adminDb.waitlistEntry.update({ where: { id: entryId }, data: { status: "offered" } });
  const slot = { startsAt: at("10:00"), endsAt: at("10:30") };
  const data = { tenantId, entryId, professionalId: professional.id, ...slot };
  const expiresAt = addMinutes(NOW, 30);
  return (await adminDb.waitlistOffer.create({ data: { ...data, expiresAt } })).id;
}

/** Quem está em dois cadastros: o que fica, com o telefone, e o que some. */
async function twoRecords() {
  const business = await createOpenBusiness();
  const { tenantId, channel, customer: kept } = business;
  const gone = await createCustomer(tenantId, { phone: null, whatsappUserId: WHATSAPP_USER_ID });
  await talkingTo(business, kept.id);

  /** Começa `work` com os dois virando um, e só deixa terminar quando ele já espera por isso. */
  async function duringMerge<T>(work: () => Promise<T>): Promise<T> {
    const { merging, waiting } = await adminDb.$transaction(async (tx) => {
      // Quem junta os cadastros para aqui, já com os dois na mão.
      await tx.$executeRaw`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const from = { phone: kept.phone, whatsappUserId: WHATSAPP_USER_ID };
      const message = { externalId: "wamid.junta", from, profileName: null, quotedId: null };
      const merging = receiveMessage(channel, { ...message, text: "Oi", sentAt: NOW }, NOW);
      await untilBlocking(tx);
      const waiting = Promise.allSettled([work()]);
      await untilBlocking(tx, 2);
      return { merging, waiting };
    });
    await merging;
    const [outcome] = await waiting;
    if (outcome.status === "rejected") throw outcome.reason;
    return outcome.value;
  }
  return { business, kept, gone, duringMerge };
}

it.each([
  ["do agendamento", bookedBy, lockAppointment],
  ["da espera", waitingFor, lockEntry],
  ["da conversa", talkingTo, lockConversation],
])("o dono %s some durante a espera: quem trava fica com o que o substituiu", async (...row) => {
  const [, create, lock] = row;
  const { business, kept, gone, duringMerge } = await twoRecords();
  const { tenantId } = business;
  const id = await create(business, gone.id);
  const locking = duringMerge(() =>
    withTenant(tenantId, async (db) => {
      const { customerId } = await lock(db, tenantId, id);
      const free = await adminDb.$queryRaw<unknown[]>`
        SELECT 1 FROM customers WHERE id = ${kept.id}::uuid FOR UPDATE SKIP LOCKED`;
      return { customerId, isLocked: free.length === 0 };
    }),
  );
  expect(await locking).toEqual({ customerId: kept.id, isLocked: true });
});

interface Asking {
  tenantId: string;
  actor: Actor;
  authorize: (owned: { customerId: string }) => void;
  afterwards: () => Promise<void>;
}

const CHANGES: [string, typeof bookedBy, (id: string, who: Asking) => Promise<unknown>][] = [
  [
    "remarcar",
    bookedBy,
    (appointmentId, who) => {
      const later = { startsAt: at("15:00"), source: "whatsapp" as const };
      return rescheduleAppointment({ ...who, ...later, appointmentId }, newRequest(), NOW);
    },
  ],
  ["cancelar", bookedBy, (appointmentId, who) => cancelAppointment({ ...who, appointmentId }, NOW)],
  [
    "confirmar",
    bookedBy,
    (appointmentId, who) => confirmAttendance({ ...who, appointmentId }, NOW),
  ],
  ["sair da espera", waitingFor, (entryId, who) => leaveWaitlist({ ...who, entryId }, NOW)],
  [
    "aceitar a vaga",
    offeredTo,
    (offerId, who) => acceptOffer({ ...who, offerId, source: "whatsapp" }, newRequest(), NOW),
  ],
  ["recusar a vaga", offeredTo, (offerId, who) => declineOffer({ ...who, offerId }, NOW)],
];

// Quem segue em nome do que sumiu ainda pode gravar nele, já com o outro na mão: fora da ordem.
it.each(CHANGES)(
  "%s em nome de quem some durante a espera: o dono é conferido de novo",
  async (_, create, change) => {
    const { business, gone, duringMerge } = await twoRecords();
    const { tenantId } = business;
    const id = await create(business, gone.id);
    const afterwards = vi.fn();
    const authorize = ({ customerId }: { customerId: string }) => {
      if (customerId !== gone.id) throw new Error("mudou de dono");
    };
    const who = { tenantId, actor: customerActor(gone.id), authorize, afterwards };
    await expect(duringMerge(() => change(id, who))).rejects.toThrow("mudou de dono");
    expect(afterwards).not.toHaveBeenCalled();
  },
);

it("recomeçar não deixa rastro do que a tentativa anterior gravou", async () => {
  const { tenantId } = await createBusiness();
  let attempts = 0;
  await withTenant(tenantId, async (db) => {
    attempts += 1;
    await db.customer.create({ data: { tenantId, name: `Tentativa ${attempts}` } });
    if (attempts < 3) throw new StaleLockError();
  });
  const where = { tenantId, name: { startsWith: "Tentativa" } };
  expect(await adminDb.customer.findMany({ where })).toMatchObject([{ name: "Tentativa 3" }]);
});

it("quem nunca acerta a trava desiste, e pede para tentar de novo", async () => {
  const { tenantId } = await createBusiness();
  const work = vi.fn(() => Promise.reject(new StaleLockError()));
  await expect(withTenant(tenantId, work)).rejects.toThrow(OverloadedError);
  expect(work).toHaveBeenCalledTimes(5);
});
