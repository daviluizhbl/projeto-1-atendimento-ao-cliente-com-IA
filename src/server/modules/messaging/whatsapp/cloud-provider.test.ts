import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { startStubServer, type StubServer } from "../../../../../tests/support/stub-server";
import { DeliveryError, type OutboundMessage } from "../provider";
import { createCloudProvider } from "./cloud-provider";

let meta: StubServer;
beforeAll(async () => {
  meta = await startStubServer();
});
beforeEach(() => meta.reset());
afterAll(() => meta.close());

const provider = () =>
  createCloudProvider({ accessToken: "token-de-teste", version: "v27.0", baseUrl: meta.url });

const message = (overrides: Partial<OutboundMessage> = {}): OutboundMessage => ({
  from: "1055500",
  to: { phone: "+5511987654321", whatsappUserId: "BR.abc" },
  idempotencyKey: "chave",
  content: { kind: "text", text: "Olá!" },
  ...overrides,
});
const send = (overrides?: Partial<OutboundMessage>) =>
  provider().send(message(overrides), AbortSignal.timeout(2_000));

const ACCEPTED = {
  messaging_product: "whatsapp",
  contacts: [{ input: "+5511987654321", wa_id: "551187654321" }],
  messages: [{ id: "wamid.HBgM", message_status: "accepted" }],
};

const appointment = {
  businessName: "Barbearia\ndo   Largo",
  timezone: "America/Sao_Paulo",
  serviceName: "Corte",
  professionalName: "Rafael",
  startsAt: new Date("2027-03-04T13:00:00Z"),
};

it("resposta em texto: número do negócio no endereço, token no cabeçalho e a chave junto", async () => {
  meta.reply(200, ACCEPTED);
  expect(await send()).toEqual({ externalId: "wamid.HBgM" });
  expect(meta.requests).toEqual([
    {
      method: "POST",
      path: "/v27.0/1055500/messages",
      headers: expect.objectContaining({ authorization: "Bearer token-de-teste" }),
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: "+5511987654321",
        biz_opaque_callback_data: "chave",
        type: "text",
        text: { body: "Olá!" },
      },
    },
  ]);
});

it("sem telefone, manda para o ID da pessoa no WhatsApp", async () => {
  meta.reply(200, ACCEPTED);
  await send({ to: { phone: null, whatsappUserId: "BR.abc" } });
  expect(meta.requests[0]?.body).toMatchObject({ recipient: "BR.abc" });
  expect(meta.requests[0]?.body).not.toHaveProperty("to");
});

it("o que parte do negócio vai como modelo, com as variáveis em uma linha só", async () => {
  meta.reply(200, ACCEPTED);
  await send({
    content: { kind: "appointment_reminder", asksForConfirmation: true, ...appointment },
  });
  expect(meta.requests[0]?.body).toMatchObject({
    type: "template",
    template: {
      name: "agendaia_confirmacao",
      language: { code: "pt_BR" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: "Barbearia do Largo" },
            { type: "text", text: "Corte" },
            { type: "text", text: "Rafael" },
            { type: "text", text: "quinta-feira, 04/03, às 10:00" },
          ],
        },
      ],
    },
  });
});

it("código de acesso vai no texto e no botão de copiar, como a Meta exige", async () => {
  meta.reply(200, ACCEPTED);
  await send({ content: { kind: "verification_code", businessName: "X", code: "123456" } });
  const code = [{ type: "text", text: "123456" }];
  expect(meta.requests[0]?.body).toMatchObject({
    template: {
      name: "agendaia_codigo",
      components: [
        { type: "body", parameters: code },
        { type: "button", sub_type: "url", index: "0", parameters: code },
      ],
    },
  });
});

const failureOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (error: unknown) => error,
  );

it.each([
  [400, 131026, "unreachable"],
  [403, 130403, "unreachable"],
  [400, 132001, "refused"],
  [400, 131047, "refused"],
  [429, 130429, "temporary"],
  [401, 190, "temporary"],
  [500, 999_999, "temporary"],
])("HTTP %i com o código %i é %s", async (status, code, problem) => {
  meta.reply(status, {
    error: { message: "Falhou para +5511987654321", type: "OAuthException", code },
  });
  const error = await failureOf(send());
  expect(error).toBeInstanceOf(DeliveryError);
  expect(error).toMatchObject({ code: `meta_${code}`, problem });
  // A mensagem da Meta cita o telefone, e este erro vai para o log.
  expect(String((error as Error).message)).not.toContain("5511987654321");
});

it("erro sem corpo legível, como o de um proxy no caminho, é passageiro", async () => {
  meta.reply(502, "<html>Bad gateway</html>");
  expect(await failureOf(send())).toMatchObject({ code: "http_502", problem: "temporary" });
});

it("aceita com resposta ilegível conta como enviada: repetir mandaria de novo", async () => {
  meta.reply(200, "ok");
  expect(await send()).toEqual({ externalId: null });
});

it("desiste quando o prazo acaba", async () => {
  const signal = AbortSignal.timeout(50);
  meta.hang();
  const error = await failureOf(provider().send(message(), signal));
  expect(error).toMatchObject({ name: "TimeoutError" });
});
