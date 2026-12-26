import { beforeEach, describe, expect, it } from "vitest";
import { PUT as saveNotices } from "@/app/api/customers/[id]/notices/route";
import { PATCH as saveCustomer } from "@/app/api/customers/[id]/route";
import { GET as search } from "@/app/api/customers/route";
import { getCustomer } from "@/server/modules/customers/directory";
import { signIn } from "../support/api";
import {
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { untilBlocking } from "../support/locks";
import { at } from "../support/scheduling";

let business: OpenBusinessFixture;
let cookie: string;
beforeEach(async () => {
  business = await createOpenBusiness();
  await adminDb.customer.delete({ where: { id: business.customer.id } });
  cookie = await signIn(business.tenantId, { role: "admin" });
});

const names = async (query: Record<string, string> = {}) => {
  const { body } = await call(search, "GET", { cookie, query });
  return body.customers.map(({ name }: { name: string | null }) => name);
};

describe("procurar clientes", () => {
  beforeEach(async () => {
    const { tenantId } = business;
    await createCustomer(tenantId, { name: "Natália Souza", phone: "+5511987650001" });
    await createCustomer(tenantId, { name: "José D'Ávila", phone: "+5521912340002" });
    await createCustomer(tenantId, { name: null, phone: "+5511987650003" });
    await createCustomer(tenantId, { name: "100% Beleza", phone: null, whatsappUserId: "u-1" });
    // O apóstrofo curvo é o que o teclado do iPhone escreve.
    await createCustomer(tenantId, { name: "Ana-Maria Sant’Anna", phone: "+5511933330004" });
  });

  it.each([
    ["sem acento e sem maiúscula", "natalia", ["Natália Souza"]],
    ["com acento no pedido", "JOSÉ", ["José D'Ávila"]],
    ["pelo sobrenome", "souza", ["Natália Souza"]],
    ["por parte do telefone", "98765", ["Natália Souza", null]],
    ["pelo telefone como se escreve", "(21) 91234-0002", ["José D'Ávila"]],
    ["por ninguém", "zzz", []],
    ["com o apóstrofo do nome", "José D'Ávila", ["José D'Ávila"]],
    ["com espaço no lugar do apóstrofo", "d avila", ["José D'Ávila"]],
    ["sem o apóstrofo", "davila", ["José D'Ávila"]],
    ["com o hífen do nome", "Ana-Maria", ["Ana-Maria Sant’Anna"]],
    ["sem o hífen, com outro apóstrofo", "ana maria sant'anna", ["Ana-Maria Sant’Anna"]],
    // Sem isto, o % valeria por qualquer coisa e traria todo mundo.
    ["por um curinga", "%", []],
  ])("%s", async (_, text, expected) => {
    expect(await names({ search: text })).toEqual(expected);
  });

  it("sem procurar nada vem em ordem de nome, com os sem nome no fim", async () => {
    expect(await names()).toEqual([
      "100% Beleza",
      "Ana-Maria Sant’Anna",
      "José D'Ávila",
      "Natália Souza",
      null,
    ]);
  });

  it("quem foi juntado a outro cadastro não aparece", async () => {
    await adminDb.customer.updateMany({
      where: { tenantId: business.tenantId, name: "Natália Souza" },
      data: { anonymizedAt: new Date(), name: null, phone: null },
    });
    expect(await names()).not.toContain("Natália Souza");
  });
});

it("a lista vem em páginas", async () => {
  const { tenantId } = business;
  await adminDb.customer.createMany({
    data: Array.from({ length: 31 }, (_, index) => ({
      tenantId,
      name: `Cliente ${String(index).padStart(2, "0")}`,
    })),
  });
  const first = (await call(search, "GET", { cookie })).body;
  expect([first.customers.length, first.hasMore]).toEqual([30, true]);
  const second = (await call(search, "GET", { cookie, query: { page: "2" } })).body;
  expect(second).toMatchObject({ customers: [{ name: "Cliente 30" }], hasMore: false });
});

describe("ficha do cliente", () => {
  it("traz os horários dos dois lados de hoje e a conversa aberta", async () => {
    const { tenantId, channel } = business;
    const customer = await createCustomer(tenantId);
    const mine = { ...business, customer };
    await adminDb.appointment.createMany({
      data: [
        appointmentData(mine, { startsAt: at("10:00", "2026-01-05"), status: "completed" }),
        appointmentData(mine, { startsAt: at("10:00", "2030-01-07") }),
        appointmentData(mine, { startsAt: at("12:00", "2030-01-07"), status: "rescheduled" }),
      ],
    });
    const conversation = await adminDb.conversation.create({
      data: { tenantId, channelId: channel.id, customerId: customer.id },
    });
    const details = await getCustomer(tenantId, customer.id);
    expect(details).toMatchObject({ wantsNotices: true, conversationId: conversation.id });
    expect(details.appointments.map(({ status }) => status)).toEqual(["confirmed", "completed"]);
  });

  it("corrige nome e telefone, e recusa o telefone de outro", async () => {
    const customer = await createCustomer(business.tenantId);
    const other = await createCustomer(business.tenantId);
    const save = (body: object) =>
      call(saveCustomer, "PATCH", { cookie, params: { id: customer.id }, body });
    expect((await save({ name: "Ana", phone: "(11) 97777-1234" })).body.customer).toMatchObject({
      name: "Ana",
      phone: "+5511977771234",
    });
    expect(await save({ phone: other.phone })).toMatchObject({
      status: 422,
      body: { error: { fields: { phone: ["Outro cliente já tem este telefone."] } } },
    });
    // O que não veio fica como está.
    expect((await save({ name: "" })).body.customer).toMatchObject({
      name: null,
      phone: "+5511977771234",
    });
    expect((await save({ phone: "" })).body.error.fields).toEqual({
      name: ["Informe nome ou telefone."],
    });
    // Salvar sem ter mudado nada não é erro.
    expect((await save({})).status).toBe(200);
    const audit = await adminDb.auditLog.findMany({ where: { entityId: customer.id } });
    expect(JSON.stringify(audit)).not.toMatch(/Ana|97777/);
  });

  it("uma tela apaga o nome e a outra, o telefone: não sobra um cadastro sem nenhum dos dois", async () => {
    const { id } = await createCustomer(business.tenantId);
    const save = (body: object) => call(saveCustomer, "PATCH", { cookie, params: { id }, body });
    const { race } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
      const race = Promise.all([save({ name: "" }), save({ phone: "" })]);
      await untilBlocking(tx, 2);
      return { race };
    });
    expect((await race).map(({ status }) => status).sort()).toEqual([200, 422]);
  });

  it("diz se há por onde avisar: pelo telefone ou só pelo WhatsApp", async () => {
    const { tenantId } = business;
    const reachable = [
      await createCustomer(tenantId),
      await createCustomer(tenantId, { phone: null, whatsappUserId: "u-2" }),
      await createCustomer(tenantId, { name: "Balcão", phone: null }),
    ];
    const details = await Promise.all(reachable.map(({ id }) => getCustomer(tenantId, id)));
    expect(details.map(({ canBeReached }) => canBeReached)).toEqual([true, true, false]);
    // O identificador do WhatsApp não interessa à tela.
    expect(JSON.stringify(details)).not.toContain("u-2");
  });

  it("anota quem pediu para parar de receber avisos, e quem pediu para voltar", async () => {
    const customer = await createCustomer(business.tenantId);
    const save = async (wantsNotices: boolean) =>
      (
        await call(saveNotices, "PUT", {
          cookie,
          params: { id: customer.id },
          body: { wantsNotices },
        })
      ).body.customer.wantsNotices;
    expect(await save(false)).toBe(false);
    expect(await save(true)).toBe(true);
    const audit = await adminDb.auditLog.findMany({
      where: { entityId: customer.id },
      orderBy: { id: "asc" },
    });
    // Na auditoria aparece quem da equipe anotou, e não o cliente.
    expect(audit.map(({ actorType }) => actorType)).toEqual(["user", "user"]);
  });
});

it("quem só atende não vê a lista de clientes", async () => {
  const staff = await signIn(business.tenantId, { role: "staff", canViewAllSchedules: true });
  expect((await call(search, "GET", { cookie: staff })).status).toBe(403);
});
