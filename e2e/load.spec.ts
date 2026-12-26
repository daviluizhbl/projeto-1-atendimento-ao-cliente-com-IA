import { expect, test, type APIResponse } from "@playwright/test";
import { addDaysToDate, instantAt } from "@/lib/time";
import { signatureOf } from "@/server/modules/messaging/whatsapp/signature";
import { isolatedEnv } from "../tests/support/isolated-env";
import { inboundWebhook } from "../tests/support/whatsapp";
import {
  createBookableBusiness,
  DAY,
  TIMEZONE,
  withDatabase,
  type BookableBusiness,
} from "./fixtures";
import { newAddress } from "./network";

// Carga leve: o que um dia movimentado traria em um minuto, de uma vez. Não mede o limite do
// sistema, e sim que nada falha, se perde ou se repete com pedidos ao mesmo tempo. Roda sozinha,
// depois dos outros testes (ver playwright.config.ts), senão os tempos seriam os deles.

const REQUESTS = 100;
const AT_ONCE = 10;
/** Com folga, para valer também em máquina lenta. Os tempos de verdade saem no terminal. */
const P95_LIMIT_MS = 1_500;

test.describe.configure({ mode: "serial" });

/** Faz os pedidos em até dez filas, cada um de um endereço, e devolve as respostas na ordem. */
async function fire<Item>(
  what: string,
  items: Item[],
  ask: (item: Item, headers: Record<string, string>) => Promise<APIResponse>,
): Promise<APIResponse[]> {
  const responses: APIResponse[] = [];
  const times: number[] = [];
  const queue = [...items.entries()];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, item] = next;
      const startedAt = performance.now();
      responses[index] = await ask(item, newAddress());
      times.push(performance.now() - startedAt);
    }
  };
  const startedAt = performance.now();
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const seconds = (performance.now() - startedAt) / 1000;

  times.sort((a, b) => a - b);
  const percentile = (share: number) => times[Math.ceil(times.length * share) - 1] ?? 0;
  const inMs = (time: number) => `${Math.round(time)} ms`;
  console.log(
    `Carga, ${what}: ${items.length} pedidos, ${AT_ONCE} por vez, ` +
      `${Math.round(items.length / seconds)} por segundo; metade em até ${inMs(percentile(0.5))}, ` +
      `95% em até ${inMs(percentile(0.95))}, o mais lento em ${inMs(percentile(1))}.`,
  );
  expect(percentile(0.95), what).toBeLessThan(P95_LIMIT_MS);
  return responses;
}

const statusesOf = (responses: APIResponse[]) => [
  ...new Set(responses.map((response) => response.status())),
];

test("webhook: muitos clientes escrevem juntos, com avisos repetidos, e nada se perde nem se duplica", async ({
  request,
}) => {
  const { tenantId, slug } = await createBookableBusiness();
  const notices = Array.from({ length: REQUESTS }, (_, index) =>
    inboundWebhook(slug, { phone: String(5511980000000 + index), text: "Quero marcar um corte" }),
  );
  // A Meta repete o aviso quando a resposta demora: aqui, um em cada cinco chega em dobro.
  const received = notices.flatMap((notice, index) =>
    index % 5 === 0 ? [notice, notice] : notice,
  );
  const secret = isolatedEnv("e2e").WHATSAPP_APP_SECRET;
  const responses = await fire("webhook", received, (notice, headers) => {
    const body = Buffer.from(JSON.stringify(notice));
    const signed = { "x-hub-signature-256": signatureOf(body, secret) };
    return request.post("/api/webhooks/whatsapp", {
      data: body,
      headers: { ...headers, ...signed, "content-type": "application/json" },
    });
  });
  expect(statusesOf(responses)).toEqual([200]);

  const where = { tenantId };
  const stored = await withDatabase(async (prisma) => ({
    customers: await prisma.customer.count({ where }),
    conversations: await prisma.conversation.count({ where }),
    messages: await prisma.message.count({ where }),
    toAnswer: await prisma.outboxEvent.count({
      where: { ...where, type: "conversation.received" },
    }),
  }));
  expect(stored).toEqual({
    customers: REQUESTS,
    conversations: REQUESTS,
    messages: REQUESTS,
    toAnswer: REQUESTS,
  });
});

/** Quantos dias a página pede de uma vez. */
const DAYS_SHOWN = 14;

test("página pública e disponibilidade: muita gente procura horário junto, e todos veem o mesmo", async ({
  request,
}) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina", "Caio", "Duda", "Bia"] });
  await fillAgenda(business);
  const visits = Array.from({ length: REQUESTS }, () => business.slug);

  const pages = await fire("página pública", visits, (slug, headers) =>
    request.get(`/agendar/${slug}`, { headers }),
  );
  expect(statusesOf(pages)).toEqual([200]);
  // Cada visita com a sua política de conteúdo: nenhuma página pode ter vindo pronta de outra.
  const policies = pages.map((page) => page.headers()["content-security-policy"]);
  expect(new Set(policies).size).toBe(REQUESTS);

  const params = {
    serviceId: business.serviceId,
    from: DAY,
    to: addDaysToDate(DAY, DAYS_SHOWN - 1),
  };
  const searches = await fire("disponibilidade", visits, (slug, headers) =>
    request.get(`/api/public/${slug}/availability`, { params, headers }),
  );
  expect(statusesOf(searches)).toEqual([200]);
  const answers = new Set(await Promise.all(searches.map((search) => search.text())));
  expect(answers.size).toBe(1);
  const { openings } = JSON.parse([...answers][0] ?? "") as { openings: { startsAt: string }[] };
  const free = openings.map(({ startsAt }) => startsAt);
  expect(free).toContain(instantAt(DAY, 16 * 60, TIMEZONE).toISOString());
  expect(free).not.toContain(instantAt(DAY, 10 * 60, TIMEZONE).toISOString());
});

/** Todos ocupados das 9h às 16h, nos dias que a página mostra: a conta tem trabalho a fazer. */
async function fillAgenda({
  tenantId,
  serviceId,
  professionalIds,
  priceCents,
}: BookableBusiness): Promise<void> {
  await withDatabase(async (prisma) => {
    const { id: customerId } = await prisma.customer.create({ data: { tenantId, name: "Bia" } });
    const taken = (professionalId: string, day: number, turn: number) => {
      const startsAt = instantAt(addDaysToDate(DAY, day), 540 + turn * 30, TIMEZONE);
      const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
      return {
        ...{ tenantId, serviceId, professionalId, customerId, priceCents, startsAt, endsAt },
        ...{ blockedFrom: startsAt, blockedUntil: endsAt },
        ...{ status: "confirmed" as const, source: "panel" as const },
      };
    };
    const turns = Array.from({ length: 14 }, (_, turn) => turn);
    const days = Array.from({ length: DAYS_SHOWN }, (_, day) => day);
    await prisma.appointment.createMany({
      data: professionalIds.flatMap((id) =>
        days.flatMap((day) => turns.map((turn) => taken(id, day, turn))),
      ),
    });
  });
}
