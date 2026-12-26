import { beforeAll, describe, expect, it } from "vitest";
import type { Principal } from "@/server/modules/auth/principal";
import { permissionsOf } from "@/server/modules/auth/permissions";
import { loadBoard } from "@/server/modules/scheduling/board";
import {
  adminDb,
  appointmentData,
  createBusiness,
  type BusinessFixture,
} from "../support/fixtures";

const NOON = new Date("2027-03-01T15:00:00Z"); // 12:00 em São Paulo

let business: BusinessFixture;
let colleagueId: string;
beforeAll(async () => {
  business = await createBusiness();
  const colleague = await adminDb.professional.create({
    data: { tenantId: business.tenantId, name: "Colega" },
  });
  colleagueId = colleague.id;
  const appointments = [
    { startsAt: new Date("2027-03-01T17:00:00Z") },
    { startsAt: new Date("2027-03-01T13:00:00Z") },
    { startsAt: new Date("2027-03-01T13:00:00Z"), professionalId: colleagueId },
    { startsAt: new Date("2027-03-01T19:00:00Z"), status: "rescheduled" as const },
    // 23:30 do dia 1º em São Paulo: em UTC já é dia 2.
    { startsAt: new Date("2027-03-02T02:30:00Z") },
    // 00:00 do dia 2 em São Paulo.
    { startsAt: new Date("2027-03-02T03:00:00Z") },
  ];
  await adminDb.appointment.createMany({
    data: appointments.map((options) => appointmentData(business, options)),
  });
});

const principal = (overrides: {
  role: "owner" | "staff";
  professionalId?: string;
  canViewAllSchedules?: boolean;
}): Principal => ({
  tenantId: business.tenantId,
  membershipId: "irrelevante",
  role: overrides.role,
  professionalId: overrides.professionalId ?? null,
  permissions: permissionsOf({ canViewAllSchedules: false, ...overrides }),
  user: { id: "u", name: "Pessoa", email: "pessoa@exemplo.test" },
  tenant: { name: "Negócio", slug: "negocio", timezone: "America/Sao_Paulo" },
});

const summary = async (who: Principal) =>
  (await loadBoard(who, { from: "2027-03-01", to: "2027-03-01" })).appointments.map(
    ({ startsAt, professionalName }) =>
      `${startsAt.toISOString().slice(5, 16)} ${professionalName}`,
  );

describe("os agendamentos do dia no quadro", () => {
  it("quem vê tudo recebe o dia local inteiro, em ordem, sem o horário antigo de remarcação", async () => {
    const everything = [
      "03-01T13:00 Colega",
      "03-01T13:00 Rita",
      "03-01T17:00 Rita",
      "03-02T02:30 Rita",
    ];
    expect(await summary(principal({ role: "owner" }))).toEqual(everything);
    expect(
      await summary(
        principal({ role: "staff", professionalId: colleagueId, canViewAllSchedules: true }),
      ),
    ).toEqual(everything);
  });

  it("staff recebe só a própria agenda", async () => {
    expect(await summary(principal({ role: "staff", professionalId: colleagueId }))).toEqual([
      "03-01T13:00 Colega",
    ]);
  });

  it("staff sem profissional ligado não recebe nada", async () => {
    expect(await summary(principal({ role: "staff" }))).toEqual([]);
  });

  it("não traz agenda de outro negócio", async () => {
    const other = await createBusiness();
    await adminDb.appointment.create({ data: appointmentData(other, { startsAt: NOON }) });
    expect(await summary(principal({ role: "owner" }))).toHaveLength(4);
  });
});
