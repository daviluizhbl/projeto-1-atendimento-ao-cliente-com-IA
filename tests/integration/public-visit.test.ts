import { beforeEach, describe, expect, it } from "vitest";
import { GET as openings } from "@/app/api/public/[slug]/appointments/[id]/openings/route";
import { GET as mine } from "@/app/api/public/[slug]/appointments/route";
import { GET as catalog } from "@/app/api/public/[slug]/route";
import { DELETE as leave } from "@/app/api/public/[slug]/visit/route";
import { changeSlug } from "@/server/modules/business/profile";
import { DAY, slot, visit } from "../support/api";
import {
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { at, staffActor } from "../support/scheduling";

let business: OpenBusinessFixture;
beforeEach(async () => {
  business = await createOpenBusiness();
});

describe("não é você?", () => {
  it("encerra a visita: o cookie some do navegador e deixa de valer no servidor", async () => {
    const visitor = await visit(business);
    expect((await call(mine, "GET", visitor)).status).toBe(200);
    const { status, headers } = await call(leave, "DELETE", visitor);
    expect(status).toBe(204);
    expect(headers.get("set-cookie")).toMatch(/^agendaia_customer_[^=]+=;.*Max-Age=0/);
    expect((await call(mine, "GET", visitor)).status).toBe(401);
  });

  it("encerrar uma não derruba a de outra pessoa, e sem visita não é erro", async () => {
    const [first, second] = [await visit(business), await visit(business)];
    await call(leave, "DELETE", first);
    expect((await call(mine, "GET", second)).status).toBe(200);
    const { params } = first;
    expect((await call(leave, "DELETE", { params })).status).toBe(204);
  });
});

describe("para onde o cliente pode levar o horário dele", () => {
  it("mostra só o que o cliente pode, com o próprio horário livre", async () => {
    const visitor = await visit(business);
    const customer = await createCustomer(business.tenantId, { phone: visitor.phone });
    const data = appointmentData({ ...business, customer }, { startsAt: at("10:00", DAY) });
    const { id } = await adminDb.appointment.create({ data });
    const query = { from: DAY, to: DAY };
    const params = { ...visitor.params, id };
    const { body } = await call(openings, "GET", { ...visitor, params, query });
    const starts = body.openings.map(({ startsAt }: { startsAt: string }) => startsAt);
    expect(starts).toContain(slot("10:15"));
    expect(starts).not.toContain(slot("10:00"));

    const stranger = await visit(business);
    expect((await call(openings, "GET", { ...stranger, params, query })).status).toBe(404);
  });
});

it("o link antigo mostra o negócio, com o endereço novo para a página se corrigir", async () => {
  const { tenant, tenantId } = business;
  const slug = `novo-${crypto.randomUUID().slice(0, 8)}`;
  await changeSlug(tenantId, slug, staffActor());
  const { status, body } = await call(catalog, "GET", { params: { slug: tenant.slug } });
  expect(status).toBe(200);
  expect(body.business.name).toBe(tenant.name);

  // E a visita aberta pelo link novo vale no antigo: é o mesmo negócio.
  const visitor = await visit({ ...business, tenant: { ...tenant, slug } });
  const params = { slug: tenant.slug };
  expect((await call(mine, "GET", { ...visitor, params })).status).toBe(200);
});
