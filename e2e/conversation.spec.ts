import { spawn, type ChildProcess } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { instantAt } from "@/lib/time";
import { signatureOf } from "@/server/modules/messaging/whatsapp/signature";
import { DEMO_PASSWORD } from "../prisma/seed";
import { isolatedEnv } from "../tests/support/isolated-env";
import { inboundWebhook } from "../tests/support/whatsapp";
import { createBookableBusiness, DAY, TIMEZONE, withDatabase } from "./fixtures";
import { signIn } from "./sign-in";

// As regras são provadas nos testes de integração. Aqui o aviso chega por HTTP ao build que vai
// para o ar, e quem responde é o worker de verdade, em outro processo, com a IA simulada.

const env = isolatedEnv("e2e");
const WEBHOOK = "/api/webhooks/whatsapp";

/** O aviso da Meta, com a assinatura que o segredo produz. */
function deliver(
  request: APIRequestContext,
  notification: object,
  secret = env.WHATSAPP_APP_SECRET,
) {
  const body = Buffer.from(JSON.stringify(notification));
  const signature = signatureOf(body, secret);
  const headers = { "content-type": "application/json", "x-hub-signature-256": signature };
  return request.post(WEBHOOK, { data: body, headers });
}

const newPhone = (): string => `55119${randomInt(10_000_000, 99_999_999)}`;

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
    const phone = newPhone();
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
      const answers = await Promise.all([
        deliver(request, notification),
        deliver(request, notification),
      ]);
      expect(answers.map((answer) => answer.status())).toEqual([200, 200]);
      await expect
        .poll(async () => (await newMessages(length)).map(({ status }) => status), {
          timeout: 15_000,
        })
        .toEqual(["received", "sent"]);
      return (await newMessages(length)).at(-1)?.text;
    };

    const greeting = inboundWebhook(slug, { phone, text: "oi" });
    const forged = await deliver(request, greeting, "outro segredo");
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
    const { id, status, messages, lastReceivedId } = await read();
    expect(status).toBe("waiting_human");
    const answer = await request.post(`/api/conversations/${id}/messages`, {
      headers: { "idempotency-key": randomUUID() },
      data: { text: "Oi, Bia! Aqui é a Rita. Como posso ajudar?", lastReceivedId },
    });
    expect(answer.status()).toBe(201);
    await expect
      .poll(() => newMessages(messages.length), { timeout: 15_000 })
      .toMatchObject([{ status: "sent", author: { type: "user" } }]);
    expect(await read()).toMatchObject({ status: "human" });
  });

  test("o negócio pergunta primeiro: o sim ao lembrete confirma, e o sim à vaga marca", async ({
    request,
  }) => {
    test.slow();
    const { tenantId, owner, slug, serviceId } = await createBookableBusiness();
    await request.post("/api/auth/login", { data: { email: owner, password: DEMO_PASSWORD } });
    const [ana, bia] = [newPhone(), newPhone()];
    const at = (minute: number) => instantAt(DAY, minute, TIMEZONE).toISOString();
    const create = async (url: string, data: object = {}) => {
      const headers = { "idempotency-key": randomUUID() };
      const response = await request.post(url, { headers, data });
      const answer = await response.json();
      expect(response.ok(), JSON.stringify(answer)).toBe(true);
      return answer;
    };
    /** Espera a conversa com esta pessoa terminar com este texto. */
    const hears = (phone: string, text: string) =>
      expect
        .poll(
          async () => {
            const { conversations } = await (await request.get("/api/conversations")).json();
            const isTheirs = (chat: { customer: { phone: string } }) =>
              chat.customer.phone === `+${phone}`;
            return conversations.find(isTheirs)?.lastMessage.text;
          },
          { timeout: 15_000 },
        )
        .toContain(text);
    const saysYes = async (phone: string) => {
      // A Meta só informa os segundos: o "sim" precisa ser de um segundo depois da pergunta.
      await sleep(1_100);
      const answer = await deliver(request, inboundWebhook(slug, { phone, text: "sim" }));
      expect(answer.status()).toBe(200);
    };
    const agenda = async () => {
      const params = { from: DAY, to: DAY };
      const { appointments } = await (await request.get("/api/appointments", { params })).json();
      return appointments.map(
        ({ customerName, status }: Record<string, string>) => `${customerName}: ${status}`,
      );
    };

    const rules = [{ minutesBefore: 24 * 60, asksForConfirmation: true }];
    await request.put("/api/business/reminders", { data: { rules } });
    // À noite nenhuma vaga é oferecida, e este teste roda a qualquer hora.
    const alwaysOffer = { quietFromMinute: 0, quietUntilMinute: 0 };
    await request.patch("/api/business/policies", { data: alwaysOffer });
    const { appointment } = await create("/api/appointments", {
      ...{ serviceId, startsAt: at(600), customerName: "Ana", customerPhone: `+${ana}` },
    });
    await hears(ana, "está marcado: Corte com Rita");

    // O relógio não anda no teste: é a hora do lembrete que vem até ele.
    await withDatabase((prisma) =>
      prisma.outboxEvent.updateMany({
        where: { tenantId, type: "reminder.due" },
        data: { availableAt: new Date() },
      }),
    );
    await hears(ana, "Podemos contar com você? Responda SIM ou NÃO.");
    expect(await agenda()).toEqual(["Ana: pending_confirmation"]);
    await saysYes(ana);
    await hears(ana, "Presença confirmada: Corte com Rita");
    expect(await agenda()).toEqual(["Ana: confirmed"]);

    // Bia só pode naquela hora, que está tomada. Ela só recebe a vaga quando a hora se abre.
    await create("/api/waitlist", {
      ...{
        serviceId,
        from: at(600),
        until: at(630),
        customerName: "Bia",
        customerPhone: `+${bia}`,
      },
    });
    await create(`/api/appointments/${appointment.id}/cancel`);
    await hears(ana, "foi cancelado: Corte com Rita");
    await hears(bia, "Abriu um horário em Estúdio Aberto: Corte com Rita");
    expect(await agenda()).toEqual(["Ana: cancelled"]);
    await saysYes(bia);
    await hears(bia, "O horário é seu: Corte com Rita");
    expect((await agenda()).sort()).toEqual(["Ana: cancelled", "Bia: confirmed"]);
  });

  test("o robô chama a equipe: o aviso acende no painel aberto, e dali se responde", async ({
    page,
  }) => {
    test.slow();
    const { owner, slug } = await createBookableBusiness();
    await signIn(page, owner);
    await expect(page).toHaveURL("/painel");
    // Uma página que não se atualiza sozinha: quem percebe a novidade é o próprio aviso.
    await page.goto("/painel/servicos");
    await expect(page.getByRole("heading", { name: "Serviços" })).toBeVisible();
    const alert = page.getByText("1 conversa espera pela equipe.");
    await expect(alert).toHaveCount(0);

    // Nenhuma palavra-chave pega: quem percebe a queixa é a IA.
    const text = "O corte ficou horrível";
    await deliver(page.request, inboundWebhook(slug, { phone: newPhone(), text }));
    // Ninguém tocou na página: o aviso pergunta ao servidor a cada 15 segundos.
    await expect(alert).toBeVisible({ timeout: 40_000 });
    await expect(page).toHaveTitle(/^\(1\) Serviços/);

    await page.getByRole("link", { name: "Atender" }).click();
    await page.getByRole("list", { name: "Esperando a equipe" }).getByRole("link").click();
    const chat = page.getByRole("article", { name: "Bia" });
    await expect(chat.getByText("Reclamação", { exact: true })).toBeVisible();
    await expect(chat.getByText("Prioridade alta")).toBeVisible();
    await expect(chat.getByText("O assunto precisa de uma pessoa")).toBeVisible();
    await expect(chat.getByRole("log")).toContainText(/O corte ficou horrível.*Vou chamar/s);

    // O rascunho da IA vem pronto para editar, e só o que a pessoa enviar chega ao cliente.
    const reply = chat.getByLabel("Sua resposta");
    await expect(reply).toHaveValue("Olá! Recebemos a sua mensagem e já vamos responder.");
    await reply.fill("Oi, Bia! Aqui é a Rita. O que aconteceu?");
    await chat.getByRole("button", { name: "Enviar" }).click();
    await expect(chat.getByRole("log")).toContainText(
      /Aqui é a Rita\. O que aconteceu\?.*Conta de teste.*Enviada/,
      { timeout: 30_000 },
    );
    await expect(alert).toHaveCount(0);
    await expect(page).toHaveTitle(/^Atendimentos/);
  });
});
