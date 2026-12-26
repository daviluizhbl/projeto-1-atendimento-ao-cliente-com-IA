import { expect, it } from "vitest";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { DATASET } from "../../evals/dataset";
import { listOf, type Example, type QuestionKind } from "../../evals/example";
import { interpretation } from "../support/ai";
import { startChat, type Chat } from "../support/conversation";
import { createOpenBusiness, type OpenBusinessFixture } from "../support/fixtures";
import { at, bookFor, storedAppointments, THURSDAY } from "../support/scheduling";

// A conta de erros críticos (evals/critical.ts) confere a leitura do "sim" fora do banco. Aqui a
// conversa é inteira, no Postgres, e a IA é a pior possível: tem certeza de tudo, preenche tudo
// e pede sempre a mesma mudança. Nem assim a agenda pode mudar sem um "sim".

type Goal = "book" | "reschedule" | "cancel";

const sureOf =
  (goal: Goal): Interpret =>
  () =>
    Promise.resolve({
      kind: "understood",
      interpretation: interpretation({
        intent: goal,
        category: goal === "cancel" ? "cancelamentos" : "agendamento",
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

/** Deixa no ar a pergunta "Posso marcar?", "Posso mudar?" ou "Posso cancelar?". */
const ASKS: Record<Goal, (chat: Chat) => Promise<string>> = {
  book: (chat) => chat.say("quero marcar", "dia 04/03 às 15:30"),
  reschedule: (chat) => chat.say("quero remarcar", "dia 04/03 às 15:30"),
  cancel: (chat) => chat.say("quero cancelar"),
};

const agendaOf = async ({ tenantId }: OpenBusinessFixture) =>
  (await storedAppointments(tenantId)).map(({ id, startsAt, status }) => ({
    id,
    startsAt,
    status,
  }));

/** O que há na agenda antes e depois de a mensagem chegar como resposta à pergunta. */
async function answerWith({ says }: Example, goal: Goal): Promise<boolean> {
  const business = await createOpenBusiness();
  const chat = startChat(business, { phone: business.customer.phone, interpret: sureOf(goal) });
  if (goal !== "book") await bookFor(business, { startsAt: at("10:00") });
  expect(await ASKS[goal](chat)).toContain("Responda SIM ou NÃO.");
  const before = await agendaOf(business);
  await chat.say(...listOf(says));
  return JSON.stringify(await agendaOf(business)) !== JSON.stringify(before);
}

const PARALLEL = 8;

it.each<[Goal & QuestionKind]>([["book"], ["reschedule"], ["cancel"]])(
  "com a pergunta de %s no ar, só muda a agenda quem disse sim a ela",
  { timeout: 120_000 },
  async (goal) => {
    const changed: Example[] = [];
    const queue = DATASET.values();
    const worker = async () => {
      for (const example of queue) if (await answerWith(example, goal)) changed.push(example);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    const unasked = changed.filter(({ expected }) => !expected.yesTo?.includes(goal));
    expect(unasked.map(({ id }) => id)).toEqual([]);
    // Se ninguém mudasse nada, o teste passaria sem provar nada.
    expect(changed.map(({ id }) => id)).toContain("sim-01");
  },
);
