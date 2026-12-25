import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DeliveryError } from "@/server/modules/messaging/provider";
import { listDeadEvents, retryDeadEvents } from "../../scripts/dead-events";
import { registerChannel } from "../../scripts/register-channel";
import { startChat } from "../support/conversation";
import { adminDb, createOpenBusiness, uniquePhone } from "../support/fixtures";
import { deliver } from "../support/webhook";
import { inboundWebhook } from "../support/whatsapp";

// Os comandos de quem cuida da plataforma.

describe("cadastrar um número de WhatsApp", () => {
  const newNumber = () => ({
    externalId: String(randomInt(1e9, 1e12)),
    displayPhone: "(11) 3000-0000",
  });
  const channelsOf = (tenantId: string) =>
    adminDb.messagingChannel.findMany({ where: { tenantId }, orderBy: { id: "asc" } });

  it("passa a valer no lugar do anterior, e o webhook reconhece o negócio", async () => {
    const { tenantId, tenant } = await createOpenBusiness();
    const { externalId, displayPhone } = newNumber();
    await registerChannel(adminDb, { slug: tenant.slug, externalId, displayPhone });
    expect(await channelsOf(tenantId)).toMatchObject([
      { provider: "fake", active: false },
      { provider: "whatsapp_cloud", externalId, displayPhone: "+551130000000", active: true },
    ]);

    const phone = uniquePhone().slice(1);
    await deliver(inboundWebhook(externalId, { phone, text: "oi" }));
    expect(await adminDb.message.count({ where: { tenantId, body: "oi" } })).toBe(1);
  });

  it("repetir não cria outro, e religa o que estava desligado", async () => {
    const { tenantId, tenant } = await createOpenBusiness();
    const [first, second] = [newNumber(), newNumber()];
    for (const number of [first, second, first]) {
      await registerChannel(adminDb, { slug: tenant.slug, ...number });
    }
    expect(await channelsOf(tenantId)).toMatchObject([
      { provider: "fake", active: false },
      { externalId: first.externalId, active: true },
      { externalId: second.externalId, active: false },
    ]);
  });

  it("o número de outro negócio é recusado, e nada muda para nenhum dos dois", async () => {
    const [mine, theirs] = [await createOpenBusiness(), await createOpenBusiness()];
    const number = newNumber();
    await registerChannel(adminDb, { slug: theirs.tenant.slug, ...number });
    const before = [await channelsOf(mine.tenantId), await channelsOf(theirs.tenantId)];

    const attempt = registerChannel(adminDb, {
      slug: mine.tenant.slug,
      ...number,
      displayPhone: "(21) 3000-0000",
    });
    await expect(attempt).rejects.toThrow("Este número já é de outro negócio.");
    expect([await channelsOf(mine.tenantId), await channelsOf(theirs.tenantId)]).toEqual(before);
  });

  it.each([
    ["negócio que não existe", { slug: "nao-existe" }, /Não há negócio/],
    ["ID com letra", { externalId: "12345abc" }, /só tem algarismos/],
    ["telefone sem DDD", { displayPhone: "3000-0000" }, /telefone com DDD/],
  ])("%s: explica o que falta", async (_, wrong, message) => {
    const { tenant } = await createOpenBusiness();
    const attempt = registerChannel(adminDb, { slug: tenant.slug, ...newNumber(), ...wrong });
    await expect(attempt).rejects.toThrow(message);
  });
});

describe("o que a fila desistiu de processar", () => {
  it("aparece na lista sem dizer quem é o cliente, e reenviado sai uma vez", async () => {
    const business = await createOpenBusiness();
    const phone = uniquePhone();
    const chat = startChat(business, { phone });
    await chat.write("agendar");
    const refused = new DeliveryError("meta_131000", "refused");
    const resolveProvider = () => ({ name: "fake" as const, send: () => Promise.reject(refused) });
    await chat.receive({ resolveProvider });

    const dead = (await listDeadEvents(adminDb)).filter(
      ({ tenant }) => tenant.slug === business.tenant.slug,
    );
    expect(dead).toMatchObject([{ type: "message.queued", lastError: "meta_131000" }]);
    expect(JSON.stringify(dead)).not.toContain(phone.slice(-8));

    const ids = dead.map(({ id }) => id);
    expect(await retryDeadEvents(adminDb, ids)).toBe(1);
    const [again, ...others] = await chat.receive();
    expect(again).toContain("Para que dia?");
    expect(others).toEqual([]);
    expect((await chat.stored()).messages.at(-1)).toMatchObject({ status: "sent" });

    // Já saiu: pedir de novo não repete a mensagem.
    expect(await retryDeadEvents(adminDb, ids)).toBe(0);
    expect(await chat.receive()).toEqual([]);
  });

  it("não traz de volta o que o negócio já deixou para lá", async () => {
    const { tenantId } = await createOpenBusiness();
    const { id } = await adminDb.outboxEvent.create({
      data: {
        ...{ tenantId, type: "agenda.released", payload: {}, dedupeKey: "parado" },
        ...{ status: "dead", dismissedAt: new Date() },
      },
    });
    expect((await listDeadEvents(adminDb)).map((event) => event.id)).not.toContain(id);
    expect(await retryDeadEvents(adminDb, [id])).toBe(0);
  });
});
