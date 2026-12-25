import { randomBytes, randomUUID } from "node:crypto";
import { expect, test as base, type APIRequestContext } from "@playwright/test";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { DEMO_PASSWORD } from "../prisma/seed";
import { createBookableBusiness, deliverCodes, type BookableBusiness } from "./fixtures";

// As regras são provadas nos testes de integração. Aqui a API responde por HTTP, no build que
// vai para o ar: entram na conta os endereços, os cookies e o cache do Next.

const TIMEZONE = "America/Sao_Paulo";
const DAY = addDaysToDate(localDate(new Date(), TIMEZONE), 2);
const slot = (hour: number) => instantAt(DAY, hour * 60, TIMEZONE).toISOString();

const CODE = "123456";

interface Fixtures {
  business: BookableBusiness;
  /** Um aparelho novo, com cookies e endereço próprios. */
  newDevice: () => Promise<APIRequestContext>;
}

const test = base.extend<Fixtures>({
  business: async ({}, provide) => provide(await createBookableBusiness()),
  newDevice: async ({ playwright, baseURL }, provide) => {
    const devices: APIRequestContext[] = [];
    await provide(async () => {
      const address = `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::1`;
      const device = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { "x-forwarded-for": address },
      });
      devices.push(device);
      return device;
    });
    await Promise.all(devices.map((device) => device.dispose()));
  },
});

const once = () => ({ "idempotency-key": randomUUID() });

test("pelo link: confirma o telefone, marca, remarca e cancela", async ({
  business,
  newDevice,
}) => {
  const customer = await newDevice();
  const link = `/api/public/${business.slug}`;
  const openStarts = async (): Promise<string[]> => {
    const { serviceId } = business;
    const response = await customer.get(`${link}/availability`, {
      params: { from: DAY, to: DAY, serviceId },
    });
    expect(response.headers()["cache-control"]).toBe("no-store");
    const { openings } = await response.json();
    return openings.map(({ startsAt }: { startsAt: string }) => startsAt);
  };

  const { services } = await (await customer.get(link)).json();
  expect(services).toMatchObject([{ id: business.serviceId, name: "Corte" }]);
  expect(await openStarts()).toContain(slot(10));

  const request = {
    headers: once(),
    data: {
      serviceId: business.serviceId,
      startsAt: slot(10),
      customerName: "Bia",
      expectedPriceCents: business.priceCents,
    },
  };
  expect((await customer.post(`${link}/appointments`, request)).status()).toBe(401);

  const [verification = ""] = await deliverCodes(business, CODE, 1);
  const confirmed = await customer.post(`${link}/verifications/${verification}/confirm`, {
    data: { code: CODE },
  });
  expect(confirmed.status()).toBe(204);

  const booked = await customer.post(`${link}/appointments`, request);
  expect(booked.status()).toBe(201);
  const { appointment } = await booked.json();
  expect(await openStarts()).not.toContain(slot(10));

  const moved = await customer.post(`${link}/appointments/${appointment.id}/reschedule`, {
    headers: once(),
    data: { startsAt: slot(15) },
  });
  expect(moved.status()).toBe(201);
  const { appointment: current } = await moved.json();
  expect(await openStarts()).toContain(slot(10));

  // O que a equipe vê no painel, por outra conta e outro cookie.
  const staff = await newDevice();
  await staff.post("/api/auth/login", {
    data: { email: business.owner, password: DEMO_PASSWORD },
  });
  const agenda = await staff.get("/api/appointments", { params: { from: DAY, to: DAY } });
  expect((await agenda.json()).appointments).toMatchObject([
    { id: current.id, startsAt: slot(15), customerName: "Bia", status: "confirmed" },
  ]);

  const cancelled = await customer.post(`${link}/appointments/${current.id}/cancel`);
  expect(cancelled.status()).toBe(200);
  const mine = await customer.get(`${link}/appointments`);
  expect(await mine.json()).toEqual({ appointments: [] });
});

test("vinte pedidos ao mesmo tempo para o mesmo horário: um marca, dezenove recebem opções", async ({
  business,
  newDevice,
}) => {
  const link = `/api/public/${business.slug}`;
  const devices = await Promise.all(
    (await deliverCodes(business, CODE, 20)).map(async (verification) => {
      const device = await newDevice();
      const confirmed = await device.post(`${link}/verifications/${verification}/confirm`, {
        data: { code: CODE },
      });
      expect(confirmed.status()).toBe(204);
      return device;
    }),
  );

  const answers = await Promise.all(
    devices.map(async (device) => {
      const response = await device.post(`${link}/appointments`, {
        headers: once(),
        data: {
          serviceId: business.serviceId,
          startsAt: slot(10),
          customerName: "Alguém",
          expectedPriceCents: business.priceCents,
        },
      });
      return { status: response.status(), body: await response.json() };
    }),
  );

  const refused = answers.filter(({ status }) => status !== 201);
  expect(refused).toHaveLength(19);
  for (const { status, body } of refused) {
    expect(status).toBe(409);
    expect(body.error.code).toBe("slot_unavailable");
    expect(body.error.alternatives.length).toBeGreaterThan(0);
  }
});
