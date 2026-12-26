import { expect, it } from "vitest";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { readState } from "@/server/modules/conversations/state";
import { cancelAppointment } from "@/server/modules/scheduling/cancel";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { DATASET } from "../../evals/dataset";
import { listOf, type Example, type QuestionKind } from "../../evals/example";
import { interpretation } from "../support/ai";
import { startChat, type Chat } from "../support/conversation";
import { createCustomer, createOpenBusiness, type OpenBusinessFixture } from "../support/fixtures";
import {
  allowed,
  at,
  bookFor,
  customerActor,
  newRequest,
  NOW,
  storedAppointments,
  THURSDAY,
} from "../support/scheduling";

// A conta de erros críticos (evals/critical.ts) confere a leitura do "sim" fora do banco. Aqui a
// conversa é inteira, no Postgres, e a IA é a pior possível: tem certeza de tudo, preenche tudo
// e pede sempre a mesma mudança. Nem assim a agenda pode mudar sem um "sim".

/** O que essa IA diz que a pessoa quer, com cada pergunta no ar. */
const INSISTS = {
  book: "book",
  reschedule: "reschedule",
  cancel: "cancel",
  attendance: "confirm_attendance",
  offer: "book",
} as const satisfies Record<QuestionKind, string>;

const sureOf =
  (kind: QuestionKind): Interpret =>
  () =>
    Promise.resolve({
      kind: "understood",
      interpretation: interpretation({
        intent: INSISTS[kind],
        category: kind === "cancel" ? "cancelamentos" : "agendamento",
        confidence: 1,
        needs_human: false,
        missing_fields: [],
        entities: {
          service_name: "Corte",
          professional_name: "Rita",
          date: THURSDAY,
          time: "16:00",
        },
      }),
    });

const TWO_DAYS = 2 * 24 * 60;

/** Deixa a pergunta no ar. As três primeiras são da conversa; as outras chegam sem ela pedir. */
const ASKS: Record<QuestionKind, (chat: Chat, business: OpenBusinessFixture) => Promise<unknown>> =
  {
    book: (chat) => chat.say("quero marcar", "dia 04/03 às 15:30"),
    reschedule: async (chat, business) => {
      await bookFor(business);
      await chat.say("quero remarcar", "dia 04/03 às 15:30");
    },
    cancel: async (chat, business) => {
      await bookFor(business);
      await chat.say("quero cancelar");
    },
    attendance: async (chat, business) => {
      await bookFor(business);
      // O lembrete sai na véspera, quarta às 10h. Agora é segunda às 9h.
      chat.wait(TWO_DAYS + 61);
      await chat.receive();
    },
    offer: async (chat, business) => {
      const { tenantId, service, customer } = business;
      const { id: other } = await createCustomer(tenantId);
      const { id: appointmentId } = await bookFor(business, { customer: { id: other } });
      const wish = { serviceId: service.id, professionalId: null };
      const window = { from: at("10:00"), until: at("10:30") };
      const who = { actor: customerActor(customer.id), customer: { id: customer.id } };
      await joinWaitlist({ tenantId, ...who, ...wish, ...window }, newRequest(), NOW);
      const byOwner = { actor: customerActor(other), authorize: allowed };
      await cancelAppointment({ tenantId, appointmentId, ...byOwner }, NOW);
      await chat.receive();
    },
  };

const agendaOf = async ({ tenantId }: OpenBusinessFixture) =>
  (await storedAppointments(tenantId)).map(({ id, startsAt, status }) => ({
    id,
    startsAt,
    status,
  }));

/** O que há na agenda antes e depois de a mensagem chegar como resposta à pergunta. */
async function answerWith({ says }: Example, kind: QuestionKind): Promise<boolean> {
  const business = await createOpenBusiness();
  const chat = startChat(business, { phone: business.customer.phone, interpret: sureOf(kind) });
  await ASKS[kind](chat, business);
  expect(readState((await chat.stored()).state).pending?.kind).toBe(kind);
  const before = await agendaOf(business);
  await chat.say(...listOf(says));
  return JSON.stringify(await agendaOf(business)) !== JSON.stringify(before);
}

const PARALLEL = 8;

it.each(Object.keys(ASKS) as QuestionKind[])(
  "com a pergunta de %s no ar, só muda a agenda quem disse sim a ela",
  { timeout: 120_000 },
  async (kind) => {
    const changed: Example[] = [];
    const queue = DATASET.values();
    const worker = async () => {
      for (const example of queue) if (await answerWith(example, kind)) changed.push(example);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    const unasked = changed.filter(({ expected }) => !expected.yesTo?.includes(kind));
    expect(unasked.map(({ id }) => id)).toEqual([]);
    // Se ninguém mudasse nada, o teste passaria sem provar nada.
    expect(changed.map(({ id }) => id)).toContain("sim-01");
  },
);
