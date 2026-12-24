import { describe, expect, it } from "vitest";
import { inboundWebhook, statusWebhook } from "../../../../../tests/support/whatsapp";
import { isSignedByMeta, signatureOf } from "./signature";
import { readWebhook } from "./webhook";

const AT = new Date("2027-03-01T12:00:00Z");

describe("assinatura", () => {
  const body = Buffer.from('{"a":"é"}');
  const secret = "segredo-do-app";

  it("confere com um valor calculado fora daqui", () => {
    // printf '{"a":"é"}' | openssl dgst -sha256 -hmac segredo-do-app
    expect(signatureOf(body, secret)).toBe(
      "sha256=419dfb7b956677c9eab6994ec3bc2c77a87e0df1385471b495682423d6a1df32",
    );
  });

  it.each([
    ["a certa", signatureOf(body, secret), true],
    ["de outro corpo", signatureOf(Buffer.from("{}"), secret), false],
    ["de outro segredo", signatureOf(body, "outro"), false],
    ["vazia", "", false],
    ["sem o prefixo", signatureOf(body, secret).slice("sha256=".length), false],
  ])("%s", (_, header, accepted) => {
    expect(isSignedByMeta(body, header, secret)).toBe(accepted);
  });
});

describe("mensagem recebida", () => {
  const readOne = (...messages: Parameters<typeof inboundWebhook>[1][]) =>
    readWebhook(inboundWebhook("numero", ...messages)).batches[0]?.messages;

  it("traz de quem é, quando foi escrita e o texto", () => {
    const message = { phone: "5511987654321", userId: "BR.1", id: "wamid.1", at: AT, text: " Oi " };
    expect(readWebhook(inboundWebhook("numero", message))).toEqual({
      unreadable: 0,
      batches: [
        {
          channelExternalId: "numero",
          messages: [
            {
              externalId: "wamid.1",
              from: { phone: "+5511987654321", whatsappUserId: "BR.1" },
              profileName: "Bia",
              sentAt: AT,
              quotedId: null,
              text: "Oi",
            },
          ],
          updates: [],
        },
      ],
    });
  });

  it("traz a mensagem que ela citou, e ignora um contexto que não cita nenhuma", () => {
    const from = { phone: "5511987654321" };
    const text = { type: "text", text: { body: "Sim" } };
    const quoting = (context: unknown) => readOne({ ...from, content: { ...text, context } })?.[0];
    expect(quoting({ from: "551130000000", id: "wamid.2" })?.quotedId).toBe("wamid.2");
    for (const context of [{ forwarded: true }, { id: "com espaço" }, "outro formato"]) {
      expect(quoting(context)).toMatchObject({ quotedId: null, text: "Sim" });
    }
  });

  it("corta o que passa do limite sem partir um emoji ao meio", () => {
    const text = `${"a".repeat(4_095)}😀`;
    const [message] = readOne({ phone: "5511987654321", name: `${"b".repeat(119)}😀`, text }) ?? [];
    expect(message?.text).toBe("a".repeat(4_095));
    expect(message?.profileName).toBe("b".repeat(119));
  });

  it("devolve o nono dígito que a Meta omite", () => {
    expect(readOne({ phone: "551187654321" })?.[0]?.from.phone).toBe("+5511987654321");
  });

  it("quem usa nome de usuário chega sem telefone, só com o ID", () => {
    const [message] = readOne({ userId: "BR.1", name: "Caio" }) ?? [];
    expect(message?.from).toEqual({ phone: null, whatsappUserId: "BR.1" });
    expect(message?.profileName).toBe("Caio");
  });

  it("várias no mesmo aviso, cada uma com o nome de quem a mandou", () => {
    const messages = readOne(
      { phone: "5511900000001", name: "Ana", text: "1" },
      { phone: "5511900000002", name: "Bruno", text: "2" },
    );
    expect(messages?.map(({ profileName, text }) => [profileName, text])).toEqual([
      ["Ana", "1"],
      ["Bruno", "2"],
    ]);
  });

  it.each([
    [{ type: "button", button: { text: "Sim" } }, "Sim"],
    [{ type: "interactive", interactive: { button_reply: { id: "x", title: "Corte" } } }, "Corte"],
    [{ type: "interactive", interactive: { list_reply: { id: "x", title: "Barba" } } }, "Barba"],
    [{ type: "audio", audio: { id: "1" } }, "[áudio]"],
    [{ type: "image", image: { id: "1", caption: "assim" } }, "[imagem] assim"],
    [{ type: "location", location: { latitude: 1 } }, "[localização]"],
    [{ type: "unsupported", errors: [] }, "[mensagem]"],
    [{ type: "unsupported", unsupported: { type: "edit" } }, "[mensagem editada]"],
    [{ type: "edit", edit: { message: { text: { body: "sim" } } } }, "[mensagem editada]"],
    [{ type: "text", text: { body: "a\u0000b\nc\u0007" } }, "a b\nc"],
  ])("%j vira %j", (content, text) => {
    expect(readOne({ phone: "5511987654321", content })?.[0]?.text).toBe(text);
  });

  it.each([
    ["reação", { phone: "5511987654321", content: { type: "reaction", reaction: {} } }],
    ["mensagem apagada", { phone: "5511987654321", content: { type: "revoke", revoke: {} } }],
    [
      "fixar uma mensagem",
      { phone: "5511987654321", content: { type: "unsupported", unsupported: { type: "pin" } } },
    ],
    ["aviso de sistema", { phone: "5511987654321", content: { type: "system", system: {} } }],
    [
      "mensagem em grupo",
      { phone: "5511987654321", content: { type: "text", text: { body: "Oi" }, group_id: "g" } },
    ],
  ])("%s não vira conversa", (_, message) => {
    expect(readWebhook(inboundWebhook("numero", message))).toMatchObject({
      unreadable: 0,
      batches: [{ messages: [] }],
    });
  });

  it("uma ilegível é contada e não derruba as outras", () => {
    const webhook = inboundWebhook(
      "numero",
      { phone: "5511900000001", id: "tem espaço" },
      {},
      { phone: "5511900000002", text: "Oi" },
    );
    const { batches, unreadable } = readWebhook(webhook);
    expect(unreadable).toBe(2);
    expect(batches[0]?.messages.map(({ text }) => text)).toEqual(["Oi"]);
  });

  it.each([[null], ["texto"], [{ object: "page", entry: [] }], [{ entry: "x" }]])(
    "%j não é aviso do WhatsApp",
    (body) => {
      expect(readWebhook(body)).toEqual({ batches: [], unreadable: 1 });
    },
  );

  it("aviso sobre outro assunto, como a análise de um modelo, é ignorado", () => {
    const changes = [{ field: "message_template_status_update", value: { event: "APPROVED" } }];
    const body = { object: "whatsapp_business_account", entry: [{ id: "1", changes }] };
    expect(readWebhook(body)).toEqual({ batches: [], unreadable: 0 });
  });
});

describe("aviso de entrega", () => {
  const updatesOf = (...statuses: Parameters<typeof statusWebhook>[1][]) =>
    readWebhook(statusWebhook("numero", ...statuses)).batches[0]?.updates;

  it("devolve a chave que mandamos", () => {
    expect(updatesOf({ id: "wamid.1", status: "delivered", key: "chave", at: AT })).toEqual([
      {
        externalId: "wamid.1",
        idempotencyKey: "chave",
        status: "delivered",
        at: AT,
        code: null,
        unreachable: false,
      },
    ]);
  });

  it.each([
    [131026, "meta_131026", true],
    [131047, "meta_131047", false],
    [undefined, "meta_unknown", false],
  ])("falha com código %s", (code, expected, unreachable) => {
    const [update] = updatesOf({ id: "wamid.1", status: "failed", code }) ?? [];
    expect(update).toMatchObject({ status: "failed", code: expected, unreachable });
    // O detalhe do erro da Meta cita o telefone.
    expect(JSON.stringify(update)).not.toContain("5511987654321");
  });

  it("situação que não conhecemos é ignorada", () => {
    expect(updatesOf({ id: "wamid.1", status: "played" })).toEqual([]);
  });
});
