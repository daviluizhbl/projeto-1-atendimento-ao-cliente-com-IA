import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as cancel } from "@/app/api/public/[slug]/appointments/[id]/cancel/route";
import { POST as reschedule } from "@/app/api/public/[slug]/appointments/[id]/reschedule/route";
import { GET as myAppointments, POST as book } from "@/app/api/public/[slug]/appointments/route";
import { GET as availability } from "@/app/api/public/[slug]/availability/route";
import { GET as catalog } from "@/app/api/public/[slug]/route";
import { POST as confirm } from "@/app/api/public/[slug]/verifications/[id]/confirm/route";
import { POST as sendCode } from "@/app/api/public/[slug]/verifications/route";
import { DELETE as endVisit } from "@/app/api/public/[slug]/visit/route";
import { DELETE as leave } from "@/app/api/public/[slug]/waitlist/[id]/route";
import { POST as accept } from "@/app/api/public/[slug]/waitlist/offers/[id]/accept/route";
import { POST as decline } from "@/app/api/public/[slug]/waitlist/offers/[id]/decline/route";
import { GET as myWaits, POST as wait } from "@/app/api/public/[slug]/waitlist/route";
import { fakeProvider } from "@/server/modules/messaging/fake-provider";
import { CODES_PER_IP, CODES_PER_PHONE } from "@/server/modules/public-page/phone-verification";
import { PUBLIC_READS, PUBLIC_WRITES } from "@/server/modules/public-page/public-route";
import { DAY, slot, visit } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  uniquePhone,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, uniqueIp } from "../support/http";
import { at } from "../support/scheduling";

afterEach(() => vi.restoreAllMocks());

const slugOf = ({ tenant }: OpenBusinessFixture) => ({ slug: tenant.slug });

describe("catálogo do link público", () => {
  it("mostra só o que dá para marcar", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const { tenantId, service, team } = business;
    const [rita, second] = team;
    await adminDb.professional.update({ where: { id: second?.id }, data: { active: false } });
    // Fora do catálogo: um desativado e um que ninguém mais faz.
    await adminDb.service.createMany({
      data: ["Antigo", "Sem ninguém"].map((name) => ({
        tenantId,
        name,
        active: name !== "Antigo",
        durationMinutes: 30,
        priceCents: 10_00,
      })),
    });

    const { status, body } = await call(catalog, "GET", { params: slugOf(business) });
    expect(status).toBe(200);
    expect(body).toEqual({
      business: {
        name: "Negócio de teste",
        phone: null,
        address: null,
        paymentMethods: null,
        timezone: "America/Sao_Paulo",
        cancelMinNoticeMinutes: 120,
        rescheduleMinNoticeMinutes: 120,
      },
      services: [
        {
          id: service.id,
          name: "Corte",
          description: null,
          durationMinutes: 30,
          priceCents: 50_00,
          maxAdvanceDays: 60,
          professionals: [{ id: rita?.id, name: "Rita" }],
        },
      ],
    });
  });

  it("link que não existe, malformado ou de negócio suspenso dá o mesmo 404", async () => {
    const { tenant } = await createOpenBusiness();
    await adminDb.tenant.update({ where: { id: tenant.id }, data: { status: "suspended" } });
    for (const slug of ["nao-existe-mesmo", "../painel", "A", tenant.slug]) {
      const { status, body } = await call(catalog, "GET", { params: { slug } });
      expect(status).toBe(404);
      expect(body.error).toMatchObject({
        code: "not_found",
        message: "Não encontramos este estabelecimento.",
      });
    }
  });
});

describe("horários livres para o cliente", () => {
  it("segue a grade e a antecedência do serviço", async () => {
    const business = await createOpenBusiness({ service: { maxAdvanceDays: 1 } });
    const query = { from: DAY, to: DAY, serviceId: business.service.id };
    const params = slugOf(business);
    expect((await call(availability, "GET", { params, query })).body).toEqual({ openings: [] });

    await adminDb.service.update({
      where: { id: business.service.id },
      data: { maxAdvanceDays: 30 },
    });
    const { openings } = (await call(availability, "GET", { params, query })).body;
    expect(openings).toHaveLength(35);
    expect(openings[0]).toEqual({
      startsAt: slot("09:00"),
      professionalIds: [business.professional.id],
    });
  });

  it("de cada horário, diz primeiro quem tem o dia mais vazio", async () => {
    const business = await createOpenBusiness({ professionals: 3 });
    const [busiest, busy, idle] = business.team.map(({ id }) => id);
    const morning = [busiest, busiest, busy].map((professionalId, index) =>
      appointmentData(business, {
        startsAt: addMinutes(at("09:00", DAY), index * 30),
        professionalId,
      }),
    );
    await adminDb.appointment.createMany({ data: morning });

    const query = { from: DAY, to: DAY, serviceId: business.service.id };
    const { openings } = (await call(availability, "GET", { params: slugOf(business), query }))
      .body;
    expect(openings).toContainEqual({
      startsAt: slot("15:00"),
      professionalIds: [idle, busy, busiest],
    });
  });
});

describe("código por telefone", () => {
  let business: OpenBusinessFixture;
  beforeAll(async () => {
    business = await createOpenBusiness();
  });

  /** Pede um código e devolve o que chegou ao telefone. */
  async function requestCode(phone = uniquePhone(), ip = uniqueIp()) {
    const send = vi.spyOn(fakeProvider, "send");
    const response = await call(sendCode, "POST", {
      params: slugOf(business),
      body: { phone },
      ip,
    });
    const message = send.mock.lastCall?.[0];
    send.mockRestore();
    if (message?.content.kind !== "verification_code") throw new Error("Nenhum código saiu.");
    return { response, message, code: message.content.code, id: response.body.id as string };
  }

  const attempt = (id: string, code: string, slug = business.tenant.slug) =>
    call(confirm, "POST", { params: { slug, id }, body: { code } });
  const wrongFor = (code: string) => (code === "000000" ? "111111" : "000000");

  it("confirma o telefone e abre uma visita que só vale neste negócio", async () => {
    const phone = uniquePhone();
    const { response, message, code, id } = await requestCode(phone);
    expect(response).toMatchObject({ status: 201, body: { id, expiresAt: expect.any(String) } });
    expect(JSON.stringify(response.body)).not.toContain(code);
    expect(message).toMatchObject({
      to: { phone },
      content: { businessName: "Negócio de teste", code: expect.stringMatching(/^\d{6}$/) },
    });
    const stored = await adminDb.phoneVerification.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(stored)).not.toContain(code);

    const confirmed = await attempt(id, code);
    expect(confirmed.status).toBe(204);
    const setCookie = confirmed.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/; HttpOnly; SameSite=Lax; Max-Age=3600$/);

    const cookie = setCookie.split(";")[0] ?? "";
    const mine = await call(myAppointments, "GET", { params: slugOf(business), cookie });
    expect(mine).toMatchObject({ status: 200, body: { appointments: [] } });

    const other = await createOpenBusiness();
    const token = cookie.split("=")[1] ?? "";
    const forged = `agendaia_customer_${other.tenant.slug}=${token}`;
    const theirs = await call(myAppointments, "GET", { params: slugOf(other), cookie: forged });
    expect(theirs).toMatchObject({
      status: 401,
      body: { error: { code: "phone_verification_required" } },
    });
  });

  it("cinco erros gastam o código: depois nem o certo entra", async () => {
    const { id, code } = await requestCode();
    for (let error = 1; error <= 5; error++) {
      const { status, body } = await attempt(id, wrongFor(code));
      expect(status).toBe(422);
      expect(body.error.code).toBe("invalid_code");
    }
    expect((await attempt(id, code)).status).toBe(422);
  });

  it("vinte palpites ao mesmo tempo valem por cinco", async () => {
    const { id, code } = await requestCode();
    await Promise.all(Array.from({ length: 20 }, () => attempt(id, wrongFor(code))));
    const { attempts } = await adminDb.phoneVerification.findUniqueOrThrow({ where: { id } });
    expect(attempts).toBe(5);
    expect((await attempt(id, code)).status).toBe(422);
  });

  it("o código vale uma vez, mesmo com dois acertos ao mesmo tempo", async () => {
    const { id, code } = await requestCode();
    const answers = await Promise.all([attempt(id, code), attempt(id, code), attempt(id, code)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 422, 422]);
    expect((await attempt(id, code)).status).toBe(422);
  });

  it("a resposta da confirmação se perdeu: repetir o pedido abre a mesma visita", async () => {
    const { id, code } = await requestCode();
    const key = randomUUID();
    const repeat = () =>
      call(confirm, "POST", { params: { ...slugOf(business), id }, body: { code }, key });
    const cookieOf = ({ headers }: Awaited<ReturnType<typeof repeat>>) =>
      headers.get("set-cookie")?.split(";")[0];
    const seen = (cookie?: string) =>
      call(myAppointments, "GET", { params: slugOf(business), cookie });

    const lost = await repeat();
    const again = await repeat();
    expect([lost.status, again.status]).toEqual([204, 204]);
    expect((await seen(cookieOf(again))).status).toBe(200);
    // Uma visita só: o cookie que ninguém recebeu não fica valendo por aí.
    expect((await seen(cookieOf(lost))).status).toBe(401);

    // Com outro código não é o mesmo pedido, nem depois que a pessoa saiu.
    expect((await attempt(id, wrongFor(code))).status).toBe(422);
    await call(endVisit, "DELETE", { params: slugOf(business), cookie: cookieOf(again) });
    expect((await repeat()).status).toBe(422);
  });

  it("código vencido, de outro negócio ou inexistente dá o mesmo erro", async () => {
    const { id, code } = await requestCode();
    const other = await createOpenBusiness();
    const answers = [
      await attempt(id, code, other.tenant.slug),
      await attempt("00000000-0000-0000-0000-000000000000", code),
    ];
    await adminDb.phoneVerification.update({ where: { id }, data: { expiresAt: new Date() } });
    answers.push(await attempt(id, code));
    const { attempts } = await adminDb.phoneVerification.findUniqueOrThrow({ where: { id } });
    expect(attempts).toBe(0);
    for (const { status, body } of answers) {
      expect(status).toBe(422);
      expect(body.error).toMatchObject({
        code: "invalid_code",
        message: "Código incorreto ou vencido. Confira ou peça outro.",
      });
    }
  });

  it("visitar outro negócio no mesmo navegador não desfaz esta visita", async () => {
    const visits = [await visit(business), await visit(await createOpenBusiness())];
    const cookie = visits.map((each) => each.cookie).join("; ");
    for (const { params } of visits) {
      expect((await call(myAppointments, "GET", { params, cookie })).status).toBe(200);
    }
  });

  it("a visita termina em uma hora", async () => {
    const { cookie, params } = await visit(business);
    expect((await call(myAppointments, "GET", { params, cookie })).status).toBe(200);
    await adminDb.phoneVerification.updateMany({
      where: { tenantId: business.tenantId, sessionTokenHash: { not: null } },
      data: { sessionExpiresAt: new Date() },
    });
    expect((await call(myAppointments, "GET", { params, cookie })).status).toBe(401);
  });

  it("não conta quem já é cliente", async () => {
    for (const phone of [business.customer.phone ?? "", uniquePhone()]) {
      const { response } = await requestCode(phone);
      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        id: expect.any(String),
        expiresAt: expect.any(String),
      });
    }
  });

  it("cinco códigos por hora para um telefone, venham de onde vierem", async () => {
    const phone = uniquePhone();
    for (let count = 1; count <= CODES_PER_PHONE.points; count++) await requestCode(phone);
    const send = vi.spyOn(fakeProvider, "send");
    const other = await createOpenBusiness();
    for (const target of [business, other]) {
      const params = slugOf(target);
      const refused = await call(sendCode, "POST", { params, body: { phone } });
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(3000);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("código que não saiu não gasta o limite do telefone", async () => {
    const phone = uniquePhone();
    const mute = await createOpenBusiness();
    await adminDb.messagingChannel.deleteMany({ where: { tenantId: mute.tenantId } });
    const send = vi.spyOn(fakeProvider, "send").mockRejectedValue(new Error("provedor fora"));
    for (const target of [mute, business]) {
      for (let count = 0; count <= CODES_PER_PHONE.points; count++) {
        const failed = await call(sendCode, "POST", { params: slugOf(target), body: { phone } });
        expect(failed.status).toBe(503);
      }
    }
    send.mockRestore();
    await requestCode(phone);
  });

  it("código que talvez tenha saído gasta", async () => {
    const options = { params: slugOf(business), body: { phone: uniquePhone() } };
    const tooSlow = new DOMException("tempo esgotado", "TimeoutError");
    vi.spyOn(fakeProvider, "send").mockRejectedValue(tooSlow);
    for (let count = 1; count <= CODES_PER_PHONE.points; count++) {
      expect((await call(sendCode, "POST", options)).status).toBe(503);
    }
    expect((await call(sendCode, "POST", options)).status).toBe(429);
  });

  it("um endereço não dispara códigos para muitos telefones", async () => {
    const ip = uniqueIp();
    for (let count = 1; count <= CODES_PER_IP.points; count++) await requestCode(undefined, ip);
    const params = slugOf(business);
    const refused = await call(sendCode, "POST", { params, ip, body: { phone: uniquePhone() } });
    expect(refused.status).toBe(429);
  });

  it("se a mensagem não sai, avisa em vez de fingir que mandou", async () => {
    vi.spyOn(fakeProvider, "send").mockRejectedValueOnce(new Error("provedor fora"));
    const failed = await call(sendCode, "POST", {
      params: slugOf(business),
      body: { phone: uniquePhone() },
    });
    expect(failed).toMatchObject({
      status: 503,
      body: { error: { code: "messaging_unavailable" } },
    });

    const mute = await createOpenBusiness();
    await adminDb.messagingChannel.updateMany({
      where: { tenantId: mute.tenantId },
      data: { active: false },
    });
    const params = slugOf(mute);
    const refused = await call(sendCode, "POST", { params, body: { phone: uniquePhone() } });
    expect(refused.status).toBe(503);
  });
});

describe("cliente marcando pelo link", () => {
  let business: OpenBusinessFixture;
  beforeAll(async () => {
    business = await createOpenBusiness();
  });

  const bookAs = (who: Awaited<ReturnType<typeof visit>>, clock: string, extra: object = {}) =>
    call(book, "POST", {
      ...who,
      body: {
        serviceId: business.service.id,
        startsAt: slot(clock),
        customerName: "Bia",
        expectedPriceCents: business.service.priceCents,
        ...extra,
      },
    });

  it("marca, vê, remarca e cancela o próprio horário", async () => {
    const visitor = await visit(business);
    const booked = await bookAs(visitor, "10:00");
    expect(booked.status).toBe(201);
    const { id } = booked.body.appointment;
    const customer = await adminDb.customer.findFirstOrThrow({
      where: { tenantId: business.tenantId, phone: visitor.phone },
    });
    expect(customer.name).toBe("Bia");
    expect(await adminDb.appointment.findUnique({ where: { id } })).toMatchObject({
      customerId: customer.id,
      source: "public_page",
      status: "confirmed",
      priceCents: 50_00,
    });
    expect(
      await adminDb.auditLog.findFirst({ where: { entityId: id, action: "booked" } }),
    ).toMatchObject({ actorType: "customer", actorId: customer.id });

    const seen = await call(myAppointments, "GET", visitor);
    expect(seen.body.appointments).toEqual([booked.body.appointment]);

    const params = { ...visitor.params, id };
    const body = { startsAt: slot("11:00") };
    const moved = await call(reschedule, "POST", { ...visitor, params, body });
    expect(moved).toMatchObject({
      status: 201,
      body: { appointment: { startsAt: slot("11:00") } },
    });

    const last = { ...visitor.params, id: moved.body.appointment.id };
    expect((await call(cancel, "POST", { ...visitor, params: last })).status).toBe(200);
    expect((await call(myAppointments, "GET", visitor)).body.appointments).toEqual([]);
  });

  it("repetir o pedido em outra visita não marca de novo, e a chave é só da pessoa", async () => {
    const roomy = await createOpenBusiness({ professionals: 3 });
    const first = await visit(roomy);
    const visits = [first, await visit(roomy, first.phone), await visit(roomy)];
    const key = randomUUID();
    const ids: string[] = [];
    for (const visitor of visits) {
      const { status, body } = await call(book, "POST", {
        ...visitor,
        key,
        body: {
          serviceId: roomy.service.id,
          startsAt: slot("10:00"),
          customerName: "Bia",
          expectedPriceCents: roomy.service.priceCents,
        },
      });
      expect(status).toBe(201);
      ids.push(body.appointment.id);
    }
    const [original, repeated, someoneElse] = ids;
    expect(repeated).toBe(original);
    expect(someoneElse).not.toBe(original);
  });

  it("a resposta se perdeu e a pessoa corrigiu o nome: o horário já é dela, e fica um só", async () => {
    const roomy = await createOpenBusiness({ professionals: 2 });
    const { tenantId, service, professional } = roomy;
    const visitor = await visit(roomy);
    const ask = (customerName: string, professionalId: string | null, who = visitor) =>
      call(book, "POST", {
        ...who,
        body: {
          ...{ serviceId: service.id, professionalId, startsAt: slot("10:00"), customerName },
          expectedPriceCents: service.priceCents,
        },
      });
    const lost = await ask("Bia", professional.id);
    // Cada tentativa é outro pedido, com outra chave: mudou o nome, ou a visita venceu no meio.
    const later = await visit(roomy, visitor.phone);
    const answers = [
      await ask("Bia Prado", professional.id),
      await ask("Bia", professional.id, later),
    ];
    for (const { status, body } of answers) {
      expect(status).toBe(201);
      expect(body.appointment).toEqual(lost.body.appointment);
    }
    const { id } = lost.body.appointment;
    expect(await adminDb.appointment.count({ where: { tenantId } })).toBe(1);
    expect(await adminDb.auditLog.count({ where: { tenantId, action: "booked" } })).toBe(1);

    // Para outra pessoa continua ocupado. Com quem estiver livre, é para mais alguém: são dois.
    expect((await ask("Caio", professional.id, await visit(roomy))).status).toBe(409);
    const second = await ask("Filha da Bia", null);
    expect(second.status).toBe(201);
    expect(second.body.appointment.professional.id).toBe(roomy.team[1]?.id);

    // E o que foi cancelado não volta: marcar de novo é um pedido novo.
    await call(cancel, "POST", { ...visitor, params: { ...visitor.params, id } });
    const anew = await ask("Bia", professional.id);
    expect(anew.status).toBe(201);
    expect(anew.body.appointment.id).not.toBe(id);
  });

  it("sem confirmar o telefone, não marca nem vê nada", async () => {
    const params = slugOf(business);
    const body = {
      serviceId: business.service.id,
      startsAt: slot("12:00"),
      customerName: "Bia",
      expectedPriceCents: business.service.priceCents,
    };
    const before = await adminDb.appointment.count({ where: { tenantId: business.tenantId } });
    for (const cookie of [undefined, `agendaia_customer_${business.tenant.slug}=inventado`]) {
      const refused = await call(book, "POST", { params, body, cookie });
      expect(refused).toMatchObject({
        status: 401,
        body: { error: { code: "phone_verification_required" } },
      });
    }
    expect(await adminDb.appointment.count({ where: { tenantId: business.tenantId } })).toBe(
      before,
    );
  });

  it("não escolhe por quem marca: telefone e cliente vêm da visita", async () => {
    const visitor = await visit(business);
    for (const extra of [
      { customerId: business.customer.id },
      { customerPhone: business.customer.phone },
      { phone: business.customer.phone },
      { priceCents: 1 },
      { source: "panel" },
    ]) {
      expect((await bookAs(visitor, "12:00", extra)).status).toBe(422);
    }
  });

  it("o sim vale pelo preço que a pessoa viu: se mudou, não marca", async () => {
    const priced = await createOpenBusiness();
    const visitor = await visit(priced);
    const { id, priceCents: seen } = priced.service;
    const ask = (expectedPriceCents?: number) =>
      call(book, "POST", {
        ...visitor,
        body: { serviceId: id, startsAt: slot("10:00"), customerName: "Bia", expectedPriceCents },
      });
    const silent = await ask();
    expect(silent.status).toBe(422);
    expect(Object.keys(silent.body.error.fields)).toEqual(["expectedPriceCents"]);

    await adminDb.service.update({ where: { id }, data: { priceCents: seen + 500 } });
    expect(await ask(seen)).toMatchObject({
      status: 409,
      body: { error: { code: "price_changed" } },
    });
    const booked = await ask(seen + 500);
    expect(booked.status).toBe(201);
    expect(booked.body.appointment.priceCents).toBe(seen + 500);
  });

  it("a página não revela nem troca o nome que já está no cadastro", async () => {
    const known = await createCustomer(business.tenantId, { name: "Maria das Dores" });
    const visitor = await visit(business, known.phone ?? "");
    const booked = await bookAs(visitor, "13:00", { customerName: "Outra Pessoa" });
    expect(booked.status).toBe(201);
    const seen = await call(myAppointments, "GET", visitor);
    expect(JSON.stringify([booked.body, seen.body])).not.toContain("Maria");
    expect(await adminDb.customer.findUnique({ where: { id: known.id } })).toMatchObject({
      name: "Maria das Dores",
    });
  });

  it("segue a grade: fora dela, 409 com alternativas", async () => {
    const visitor = await visit(business);
    const { status, body } = await bookAs(visitor, "14:07");
    expect(status).toBe(409);
    expect(body.error.alternatives).toContainEqual({
      startsAt: slot("14:00"),
      professionalIds: [business.professional.id],
    });
  });

  it("depois do prazo do negócio, manda falar com o estabelecimento", async () => {
    const visitor = await visit(business, uniquePhone());
    const customer = await createCustomer(business.tenantId, { phone: visitor.phone });
    const { id } = await adminDb.appointment.create({
      data: {
        ...appointmentData(business, { startsAt: addMinutes(new Date(), 60) }),
        customerId: customer.id,
      },
    });
    const params = { ...visitor.params, id };
    const body = { startsAt: slot("15:00") };
    for (const refused of [
      await call(cancel, "POST", { ...visitor, params }),
      await call(reschedule, "POST", { ...visitor, params, body }),
    ]) {
      expect(refused).toMatchObject({
        status: 409,
        body: { error: { code: "too_late_to_change", minNoticeMinutes: 120 } },
      });
    }
    expect(await adminDb.appointment.findUnique({ where: { id } })).toMatchObject({
      status: "confirmed",
    });
  });

  it("o agendamento de outro cliente é como se não existisse", async () => {
    const { id } = await adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at("16:00", DAY) }),
    });
    const strangers = [await visit(business), await visit(business)];
    await createCustomer(business.tenantId, { phone: strangers[1]?.phone });
    for (const stranger of strangers) {
      const params = { ...stranger.params, id };
      const body = { startsAt: slot("17:00") };
      expect((await call(cancel, "POST", { ...stranger, params })).status).toBe(404);
      expect((await call(reschedule, "POST", { ...stranger, params, body })).status).toBe(404);
      expect((await call(myAppointments, "GET", stranger)).body.appointments).toEqual([]);
    }
    expect(await adminDb.appointment.findUnique({ where: { id } })).toMatchObject({
      status: "confirmed",
    });
  });

  it("um telefone não toma a agenda: dez horários futuros, e o próximo é com a equipe", async () => {
    const roomy = await createOpenBusiness();
    const visitor = await visit(roomy);
    const customer = await createCustomer(roomy.tenantId, { phone: visitor.phone });
    const taken = Array.from({ length: 10 }, (_, index) => ({
      ...appointmentData(roomy, { startsAt: addMinutes(at("09:00", DAY), index * 30) }),
      customerId: customer.id,
    }));
    await adminDb.appointment.createMany({ data: taken });
    const attempt = () =>
      call(book, "POST", {
        ...visitor,
        body: {
          serviceId: roomy.service.id,
          startsAt: slot("16:00"),
          customerName: "Bia",
          expectedPriceCents: roomy.service.priceCents,
        },
      });
    expect(await attempt()).toMatchObject({
      status: 409,
      body: { error: { code: "too_many_appointments" } },
    });

    await adminDb.appointment.updateMany({
      where: { customerId: customer.id, startsAt: at("09:00", DAY) },
      data: { status: "cancelled" },
    });
    expect((await attempt()).status).toBe(201);
  });
});

describe("lista de espera pelo link", () => {
  async function fullHour() {
    const business = await createOpenBusiness();
    const taken = await adminDb.appointment.create({
      data: appointmentData(business, { startsAt: at("10:00", DAY) }),
    });
    const visitor = await visit(business);
    const joined = await call(wait, "POST", {
      ...visitor,
      body: {
        serviceId: business.service.id,
        from: slot("10:00"),
        until: slot("10:30"),
        customerName: "Bia",
      },
    });
    return { business, taken, visitor, joined };
  }

  /** O que o worker faria quando o horário fosse liberado. */
  async function offer({ business, taken, joined }: Awaited<ReturnType<typeof fullHour>>) {
    await adminDb.appointment.update({ where: { id: taken.id }, data: { status: "cancelled" } });
    await adminDb.waitlistEntry.update({
      where: { id: joined.body.id },
      data: { status: "offered" },
    });
    return adminDb.waitlistOffer.create({
      data: {
        tenantId: business.tenantId,
        entryId: joined.body.id,
        professionalId: business.professional.id,
        startsAt: at("10:00", DAY),
        endsAt: at("10:30", DAY),
        expiresAt: addMinutes(new Date(), 30),
      },
    });
  }

  it("entra, vê a própria espera sem o nome do cadastro e sai", async () => {
    const { visitor, joined, business } = await fullHour();
    expect(joined.status).toBe(201);
    const { entries } = (await call(myWaits, "GET", visitor)).body;
    expect(entries).toEqual([
      {
        id: joined.body.id,
        status: "waiting",
        service: { id: business.service.id, name: "Corte", priceCents: 50_00 },
        professional: null,
        from: slot("10:00"),
        until: slot("10:30"),
        offer: null,
      },
    ]);
    const params = { ...visitor.params, id: joined.body.id };
    expect((await call(leave, "DELETE", { ...visitor, params })).status).toBe(204);
    expect((await call(myWaits, "GET", visitor)).body.entries).toEqual([]);
  });

  it("aceita a oferta e fica com o horário", async () => {
    const scene = await fullHour();
    const { id } = await offer(scene);
    const { entries } = (await call(myWaits, "GET", scene.visitor)).body;
    expect(entries).toMatchObject([{ status: "offered", offer: { id, startsAt: slot("10:00") } }]);

    const params = { ...scene.visitor.params, id };
    const body = { expectedPriceCents: entries[0].service.priceCents };
    const accepted = await call(accept, "POST", { ...scene.visitor, params, body });
    expect(accepted).toMatchObject({
      status: 201,
      body: { appointment: { startsAt: slot("10:00"), status: "confirmed" } },
    });
    expect((await call(myWaits, "GET", scene.visitor)).body.entries).toEqual([]);
  });

  it("o sim à oferta também vale pelo preço que a pessoa viu", async () => {
    const scene = await fullHour();
    const { id } = await offer(scene);
    const { id: serviceId, priceCents: seen } = scene.business.service;
    const take = (body: object) =>
      call(accept, "POST", { ...scene.visitor, params: { ...scene.visitor.params, id }, body });

    const silent = await take({});
    expect(silent.status).toBe(422);
    expect(Object.keys(silent.body.error.fields)).toEqual(["expectedPriceCents"]);

    await adminDb.service.update({ where: { id: serviceId }, data: { priceCents: seen + 40_00 } });
    expect(await take({ expectedPriceCents: seen })).toMatchObject({
      status: 409,
      body: { error: { code: "price_changed" } },
    });
    // Nada foi marcado, e a oferta continua de pé para quem aceitar o preço novo.
    const [entry] = (await call(myWaits, "GET", scene.visitor)).body.entries;
    expect(entry).toMatchObject({ offer: { id }, service: { priceCents: seen + 40_00 } });
    const accepted = await take({ expectedPriceCents: entry.service.priceCents });
    expect(accepted.body.appointment.priceCents).toBe(seen + 40_00);
  });

  it("recusa a oferta e continua esperando", async () => {
    const scene = await fullHour();
    const { id } = await offer(scene);
    const params = { ...scene.visitor.params, id };
    expect((await call(decline, "POST", { ...scene.visitor, params })).status).toBe(204);
    const { entries } = (await call(myWaits, "GET", scene.visitor)).body;
    expect(entries).toMatchObject([{ status: "waiting", offer: null }]);
    expect((await call(decline, "POST", { ...scene.visitor, params })).status).toBe(409);
  });

  it("a espera e a oferta de outra pessoa são como se não existissem", async () => {
    const scene = await fullHour();
    const { id } = await offer(scene);
    const stranger = await visit(scene.business);
    const toOffer = { ...stranger, params: { ...stranger.params, id } };
    const body = { expectedPriceCents: scene.business.service.priceCents };
    expect((await call(accept, "POST", { ...toOffer, body })).status).toBe(404);
    expect((await call(decline, "POST", toOffer)).status).toBe(404);
    const toEntry = { ...stranger, params: { ...stranger.params, id: scene.joined.body.id } };
    expect((await call(leave, "DELETE", toEntry)).status).toBe(404);
    expect(await adminDb.waitlistOffer.findUnique({ where: { id } })).toMatchObject({
      status: "pending",
    });
  });
});

describe("limite de requisições do link", () => {
  it.each([
    ["leituras", catalog, "GET", PUBLIC_READS.points, 200],
    ["escritas", confirm, "POST", PUBLIC_WRITES.points, 422],
  ] as const)("segura quem passa do limite de %s", async (_, route, method, points, usual) => {
    const business = await createOpenBusiness();
    const ip = uniqueIp();
    const params = { ...slugOf(business), id: "00000000-0000-0000-0000-000000000000" };
    const attempt = (from: string) =>
      call(route, method, {
        params,
        ip: from,
        ...(method === "POST" && { body: { code: "recusado" } }),
      });
    // Em levas: todas de uma vez disputariam as conexões com o banco, e o assunto aqui é outro.
    const statuses = new Set<number>();
    for (let sent = 0; sent < points; sent += 10) {
      const wave = Array.from({ length: Math.min(10, points - sent) }, () => attempt(ip));
      for (const { status } of await Promise.all(wave)) statuses.add(status);
    }
    expect(statuses).toEqual(new Set([usual]));

    const refused = await attempt(ip);
    expect(refused).toMatchObject({ status: 429, body: { error: { code: "rate_limited" } } });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await attempt(uniqueIp())).status).toBe(usual);
  });
});
