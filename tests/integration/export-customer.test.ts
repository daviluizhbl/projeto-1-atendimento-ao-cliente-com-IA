import { beforeEach, expect, it } from "vitest";
import { POST as exportRoute } from "@/app/api/customers/[id]/export/route";
import { SYSTEM } from "@/server/modules/audit/record-audit";
import { eraseCustomer } from "@/server/modules/privacy/erase-customer";
import { exportCustomer } from "@/server/modules/privacy/export-customer";
import { signIn } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createMember,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { at, NOW } from "../support/scheduling";

const PHONE = "+5511955554321";

let business: OpenBusinessFixture;
let tenantId: string;
beforeEach(async () => {
  business = await createOpenBusiness();
  tenantId = business.tenantId;
});

const createZuleica = () =>
  createCustomer(tenantId, {
    name: "Zuleica Quaresma",
    phone: PHONE,
    whatsappUserId: "BR.zuleica",
    createdAt: NOW,
    updatedAt: NOW,
  });

/** Um de cada coisa que o negócio pode guardar sobre alguém. */
async function createHistory() {
  const customer = await createZuleica();
  const { service, professional, channel } = business;
  const mine = { tenantId, customerId: customer.id };
  const startsAt = at("10:00");
  const slot = { startsAt, endsAt: at("10:30") };
  const appointment = await adminDb.appointment.create({
    data: {
      ...appointmentData({ ...business, customer }, { startsAt, status: "confirmed" }),
      createdAt: NOW,
    },
  });
  await adminDb.reminder.create({
    data: {
      tenantId,
      appointmentId: appointment.id,
      minutesBefore: 120,
      dueAt: at("08:00"),
      status: "sent",
      sentAt: at("08:01"),
    },
  });
  const entry = await adminDb.waitlistEntry.create({
    data: {
      ...mine,
      serviceId: service.id,
      status: "expired",
      earliestAt: at("09:00"),
      latestAt: at("12:00"),
      createdAt: NOW,
    },
  });
  await adminDb.waitlistOffer.create({
    data: {
      tenantId,
      entryId: entry.id,
      professionalId: professional.id,
      ...slot,
      status: "declined",
      notifiedAt: NOW,
      expiresAt: addMinutes(NOW, 30),
    },
  });
  const conversation = await adminDb.conversation.create({
    data: { ...mine, channelId: channel.id, category: "agendamento", createdAt: NOW },
  });
  const said = { tenantId, conversationId: conversation.id };
  const { user, membership } = await createMember(tenantId, { role: "staff" });
  await adminDb.user.update({ where: { id: user.id }, data: { name: "Quitéria da equipe" } });
  const incoming = await adminDb.message.create({
    data: {
      ...said,
      direction: "inbound",
      status: "received",
      authorType: "customer",
      body: "Quero cortar o cabelo",
      externalId: "wamid.1",
      createdAt: NOW,
    },
  });
  await adminDb.message.create({
    data: {
      ...said,
      direction: "outbound",
      status: "read",
      authorType: "user",
      authorId: membership.id,
      body: "Pode vir!",
      createdAt: addMinutes(NOW, 1),
    },
  });
  await adminDb.aiRun.create({
    data: {
      ...said,
      messageId: incoming.id,
      provider: "fake",
      model: "fake",
      promptVersion: "v1",
      status: "succeeded",
      latencyMs: 1,
      output: { intent: "book" },
      createdAt: NOW,
    },
  });
  await adminDb.phoneVerification.create({
    data: {
      tenantId,
      phone: PHONE,
      codeHash: "resumo do código",
      expiresAt: addMinutes(NOW, 10),
      consumedAt: addMinutes(NOW, 2),
      createdAt: NOW,
    },
  });
  return customer;
}

it("traz tudo o que se guarda sobre a pessoa, na hora do negócio", async () => {
  const { id } = await createHistory();
  const actor = SYSTEM;
  expect(await exportCustomer(tenantId, id, actor, NOW)).toEqual({
    geradoEm: "2027-03-01T09:00:00.000-03:00",
    negocio: "Negócio de teste",
    cadastro: {
      nome: "Zuleica Quaresma",
      telefone: PHONE,
      idNoWhatsApp: "BR.zuleica",
      desde: "2027-03-01T09:00:00.000-03:00",
      alteradoEm: "2027-03-01T09:00:00.000-03:00",
      pediuParaNaoReceberAvisosEm: null,
    },
    horarios: [
      {
        inicio: "2027-03-04T10:00:00.000-03:00",
        fim: "2027-03-04T10:30:00.000-03:00",
        servico: "Corte",
        profissional: "Rita",
        preco: "R$ 50,00",
        situacao: "confirmado",
        marcadoPor: "equipe",
        marcadoEm: "2027-03-01T09:00:00.000-03:00",
        lembretes: [
          {
            previstoPara: "2027-03-04T08:00:00.000-03:00",
            situacao: "enviado",
            enviadoEm: "2027-03-04T08:01:00.000-03:00",
          },
        ],
      },
    ],
    listaDeEspera: [
      {
        servico: "Corte",
        profissional: "qualquer um",
        entre: "2027-03-04T09:00:00.000-03:00",
        e: "2027-03-04T12:00:00.000-03:00",
        situacao: "venceu",
        desde: "2027-03-01T09:00:00.000-03:00",
        ofertas: [
          {
            inicio: "2027-03-04T10:00:00.000-03:00",
            fim: "2027-03-04T10:30:00.000-03:00",
            profissional: "Rita",
            situacao: "recusada",
            avisadoEm: "2027-03-01T09:00:00.000-03:00",
          },
        ],
      },
    ],
    conversas: [
      {
        desde: "2027-03-01T09:00:00.000-03:00",
        assunto: "agendamento",
        situacao: "com o robô",
        mensagens: [
          {
            em: "2027-03-01T09:00:00.000-03:00",
            de: "cliente",
            texto: "Quero cortar o cabelo",
            situacao: "recebida",
          },
          {
            em: "2027-03-01T09:01:00.000-03:00",
            // Sem dizer quem da equipe: isso é dado de outra pessoa.
            de: "equipe",
            texto: "Pode vir!",
            situacao: "lida",
          },
        ],
        oQueAInteligenciaArtificialEntendeu: [
          { em: "2027-03-01T09:00:00.000-03:00", resultado: { intent: "book" } },
        ],
      },
    ],
    confirmacoesDeTelefone: [
      {
        pedidaEm: "2027-03-01T09:00:00.000-03:00",
        confirmadaEm: "2027-03-01T09:02:00.000-03:00",
      },
    ],
  });
});

it.each([
  ["com outro telefone", "+5511955550000"],
  ["sem telefone", null],
])("só traz o que é da pessoa pedida, %s", async (_, phone) => {
  await createHistory();
  const other = await createCustomer(tenantId, { name: "Outra", phone });
  const copy = await exportCustomer(tenantId, other.id, SYSTEM, NOW);
  expect(copy).toMatchObject({
    cadastro: { nome: "Outra", telefone: phone },
    horarios: [],
    listaDeEspera: [],
    conversas: [],
    confirmacoesDeTelefone: [],
  });
});

it("o dono baixa, e fica registrado sem dizer o que havia nela", async () => {
  const { id } = await createHistory();
  const cookie = await signIn(tenantId, { role: "owner" });
  const answer = await call(exportRoute, "POST", { cookie, params: { id } });
  expect(answer).toMatchObject({ status: 200, body: { data: { cadastro: { telefone: PHONE } } } });
  expect(answer.headers.get("cache-control")).toBe("no-store");
  const audited = { where: { tenantId, action: "exported" } };
  expect(await adminDb.auditLog.findMany(audited)).toMatchObject([
    { entityType: "customer", entityId: id, actorType: "user", before: null, after: null },
  ]);
});

it("quem não é dono não baixa", async () => {
  const { id } = await createZuleica();
  const cookie = await signIn(tenantId, { role: "admin" });
  expect(await call(exportRoute, "POST", { cookie, params: { id } })).toMatchObject({
    status: 403,
  });
  expect(await adminDb.auditLog.count({ where: { tenantId, action: "exported" } })).toBe(0);
});

it("de quem já foi apagado não há o que baixar", async () => {
  const { id } = await createZuleica();
  await eraseCustomer(tenantId, id, SYSTEM, NOW);
  const cookie = await signIn(tenantId, { role: "owner" });
  expect(await call(exportRoute, "POST", { cookie, params: { id } })).toMatchObject({
    status: 404,
  });
});
