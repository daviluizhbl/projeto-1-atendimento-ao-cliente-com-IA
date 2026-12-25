import { spawn, type ChildProcess } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { signatureOf } from "@/server/modules/messaging/whatsapp/signature";
import { DEMO_PASSWORD } from "../prisma/seed";
import { isolatedEnv } from "../tests/support/isolated-env";
import { inboundWebhook } from "../tests/support/whatsapp";
import { createBookableBusiness } from "./fixtures";

// As regras são provadas nos testes de integração. Aqui o aviso chega por HTTP ao build que vai
// para o ar, e quem responde é o worker de verdade, em outro processo, com a IA simulada.

const env = isolatedEnv("e2e");
const WEBHOOK = "/api/webhooks/whatsapp";
const TIMEZONE = "America/Sao_Paulo";
const DAY = addDaysToDate(localDate(new Date(), TIMEZONE), 2);

test("a Meta confirma o endereço do webhook só com o token combinado", async ({ request }) => {
  const handshake = (token: string) =>
    request.get(WEBHOOK, {
      params: { "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "1158201444" },
    });
  expect(await (await handshake(env.WHATSAPP_VERIFY_TOKEN)).text()).toBe("1158201444");
  expect((await handshake("outro")).status()).toBe(401);
});

test.describe("com o worker no ar", () => {
  let worker: ChildProcess;
  test.beforeAll(() => {
    worker = spawn(process.execPath, ["--import", "tsx", "src/worker/main.ts"], {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, ...env },
    });
  });
  test.afterAll(() => {
    worker.kill();
  });

  test("marca pelo WhatsApp, chama a equipe e é atendida por uma pessoa", async ({ request }) => {
    // Quatro idas e voltas pela fila, de uns segundos cada: em uma máquina ocupada, demora.
    test.slow();
    const { owner, slug } = await createBookableBusiness();
    await request.post("/api/auth/login", { data: { email: owner, password: DEMO_PASSWORD } });
    const phone = `55119${randomInt(10_000_000, 99_999_999)}`;

    const deliver = (notification: object, secret = env.WHATSAPP_APP_SECRET) => {
      const body = Buffer.from(JSON.stringify(notification));
      const signature = signatureOf(body, secret);
      const headers = { "content-type": "application/json", "x-hub-signature-256": signature };
      return request.post(WEBHOOK, { data: body, headers });
    };
    const read = async () => {
      const { conversations } = await (await request.get("/api/conversations")).json();
      if (conversations.length === 0) return { messages: [] };
      const response = await request.get(`/api/conversations/${conversations[0].id}`);
      return (await response.json()).conversation;
    };
    const newMessages = async (since: number): Promise<{ status: string; text: string }[]> =>
      (await read()).messages.slice(since);
    const booked = async () => {
      const agenda = await request.get("/api/appointments", { params: { from: DAY, to: DAY } });
      return (await agenda.json()).appointments;
    };
    /** Escreve, com o aviso repetido como a Meta faz, e devolve a única resposta. */
    const say = async (text: string): Promise<string | undefined> => {
      // A Meta só informa os segundos: o "sim" precisa ser de um segundo depois da pergunta.
      await sleep(1_100);
      const { length } = (await read()).messages;
      const notification = inboundWebhook(slug, { phone, text });
      const answers = await Promise.all([deliver(notification), deliver(notification)]);
      expect(answers.map((answer) => answer.status())).toEqual([200, 200]);
      await expect
        .poll(async () => (await newMessages(length)).map(({ status }) => status), {
          timeout: 15_000,
        })
        .toEqual(["received", "sent"]);
      return (await newMessages(length)).at(-1)?.text;
    };

    const forged = await deliver(inboundWebhook(slug, { phone, text: "oi" }), "outro segredo");
    expect(forged.status()).toBe(401);
    expect(await read()).toEqual({ messages: [] });

    const [, month, day] = DAY.split("-");
    expect(await say(`Oi! Queria um corte dia ${day}/${month} às 10h, dá?`)).toContain(
      "Posso marcar? Responda SIM ou NÃO.",
    );
    expect(await booked()).toEqual([]);
    expect(await say("sim")).toContain("Marcado:");
    expect(await booked()).toMatchObject([
      {
        startsAt: instantAt(DAY, 600, TIMEZONE).toISOString(),
        status: "confirmed",
        customerName: "Bia",
      },
    ]);

    expect(await say("quero falar com uma pessoa")).toContain("Vou chamar alguém da equipe");
    const { id, status, messages } = await read();
    expect(status).toBe("waiting_human");
    const answer = await request.post(`/api/conversations/${id}/messages`, {
      headers: { "idempotency-key": randomUUID() },
      data: { text: "Oi, Bia! Aqui é a Rita. Como posso ajudar?" },
    });
    expect(answer.status()).toBe(201);
    await expect
      .poll(() => newMessages(messages.length), { timeout: 15_000 })
      .toMatchObject([{ status: "sent", author: { type: "user" } }]);
    expect(await read()).toMatchObject({ status: "human" });
  });
});
