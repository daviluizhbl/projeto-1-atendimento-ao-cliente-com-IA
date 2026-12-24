import { beforeAll, describe, it } from "vitest";
import { expectDatabaseError, PG } from "../support/database-errors";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createBusiness,
  uniquePhone,
  type BusinessFixture,
} from "../support/fixtures";

// O backend valida antes e com mensagem melhor. Aqui se prova que um bug nele não grava lixo.

let business: BusinessFixture;
let tenantId: string;
beforeAll(async () => {
  business = await createBusiness();
  ({ tenantId } = business);
});

const startsAt = new Date("2027-04-05T12:00:00Z");

const invalidWrites: Record<string, () => Promise<unknown>> = {
  "agendamento que termina antes de começar": () =>
    adminDb.appointment.create({ data: appointmentData(business, { startsAt, minutes: -30 }) }),
  "agendamento que ocupa menos tempo do que dura": () =>
    adminDb.appointment.create({
      data: {
        ...appointmentData(business, { startsAt }),
        blockedUntil: addMinutes(startsAt, 10),
      },
    }),
  "preço negativo": () =>
    adminDb.service.create({
      data: { tenantId, name: "Grátis demais", durationMinutes: 30, priceCents: -1 },
    }),
  "serviço sem duração": () =>
    adminDb.service.create({
      data: { tenantId, name: "Instantâneo", durationMinutes: 0, priceCents: 0 },
    }),
  "horário de funcionamento invertido": () =>
    adminDb.businessHour.create({
      data: { tenantId, weekday: 1, startMinute: 1080, endMinute: 540 },
    }),
  "dia da semana que não existe": () =>
    adminDb.businessHour.create({
      data: { tenantId, weekday: 7, startMinute: 540, endMinute: 1080 },
    }),
  "telefone fora do padrão internacional": () =>
    adminDb.customer.create({ data: { tenantId, phone: "(11) 90000-0000" } }),
  "cliente sem telefone e não anonimizado": () =>
    adminDb.customer.create({ data: { tenantId, name: "Sem telefone" } }),
  "cliente anonimizado que ainda tem nome": () =>
    adminDb.customer.create({ data: { tenantId, name: "Ainda aqui", anonymizedAt: startsAt } }),
  "e-mail com maiúsculas": () =>
    adminDb.user.create({ data: { email: "Ana@Exemplo.test", name: "Ana", passwordHash: "x" } }),
  "limiares de confiança invertidos": () =>
    adminDb.aiSettings.update({
      where: { tenantId },
      data: { clarifyConfidence: 0.9, executeConfidence: 0.6 },
    }),
  "link público com espaço": () =>
    adminDb.tenant.create({ data: { slug: "meu negocio", name: "Espaço" } }),
};

describe("o banco recusa valores impossíveis", () => {
  it.each(Object.keys(invalidWrites))("%s", async (name) => {
    await expectDatabaseError(invalidWrites[name]!(), PG.checkViolation);
  });

  it("dois clientes com o mesmo telefone no mesmo negócio", async () => {
    const phone = uniquePhone();
    await adminDb.customer.create({ data: { tenantId, phone } });
    await expectDatabaseError(
      adminDb.customer.create({ data: { tenantId, phone } }),
      PG.uniqueViolation,
    );
  });
});
