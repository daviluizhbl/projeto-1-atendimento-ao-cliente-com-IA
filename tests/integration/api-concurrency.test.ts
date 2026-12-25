import { describe, expect, it } from "vitest";
import { POST as cancelByStaff } from "@/app/api/appointments/[id]/cancel/route";
import { POST as rescheduleByStaff } from "@/app/api/appointments/[id]/reschedule/route";
import { POST as bookByStaff } from "@/app/api/appointments/route";
import { POST as rescheduleByCustomer } from "@/app/api/public/[slug]/appointments/[id]/reschedule/route";
import { POST as bookByCustomer } from "@/app/api/public/[slug]/appointments/route";
import { POST as accept } from "@/app/api/public/[slug]/waitlist/offers/[id]/accept/route";
import { POST as block } from "@/app/api/time-blocks/route";
import { DAY, signIn, slot, visit } from "../support/api";
import {
  addMinutes,
  adminDb,
  appointmentData,
  createCustomer,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call } from "../support/http";
import { at } from "../support/scheduling";

// Pela API, do cabeçalho à resposta, contra o Postgres de verdade.

type Answer = Awaited<ReturnType<typeof call>>;

const active = (tenantId: string) =>
  adminDb.appointment.findMany({
    where: { tenantId, status: { in: ["pending_confirmation", "confirmed", "completed"] } },
  });

const visitors = (business: OpenBusinessFixture, count: number) =>
  Promise.all(Array.from({ length: count }, () => visit(business)));

const wanted = ({ service }: OpenBusinessFixture, clock: string) => ({
  serviceId: service.id,
  startsAt: slot(clock),
  customerName: "Alguém",
});

/** O mesmo pedido, pela página pública: vai junto o preço que o cliente viu. */
const priced = (business: OpenBusinessFixture, clock: string) => ({
  ...wanted(business, clock),
  expectedPriceCents: business.service.priceCents,
});

/** Quem espera demais por uma conexão recebe 503, e insiste com a mesma chave. */
async function insist(ask: () => Promise<Answer>): Promise<Answer> {
  const answer = await ask();
  return answer.status === 503 ? insist(ask) : answer;
}

/** Um 201 por vaga; os demais recebem alternativas de verdade, sem o horário disputado. */
function expectWinners(answers: Answer[], winners: number, disputed: string) {
  const won = answers.filter(({ status }) => status === 201);
  const lost = answers.filter(({ status }) => status !== 201);
  expect(won).toHaveLength(winners);
  for (const { status, body } of lost) {
    expect(status).toBe(409);
    expect(body.error.code).toBe("slot_unavailable");
    expect(body.error.alternatives.length).toBeGreaterThan(0);
    const starts = body.error.alternatives.map(({ startsAt }: { startsAt: string }) => startsAt);
    expect(starts).not.toContain(disputed);
  }
}

describe("pedidos simultâneos para o mesmo horário", () => {
  it.each([2, 10, 100])("de %i clientes, exatamente um consegue", async (count) => {
    const business = await createOpenBusiness();
    const people = await visitors(business, count);
    const body = priced(business, "10:00");
    const answers = await Promise.all(
      people.map((who, index) =>
        insist(() => call(bookByCustomer, "POST", { ...who, key: `pedido-${index}`, body })),
      ),
    );
    expectWinners(answers, 1, slot("10:00"));
    expect(await active(business.tenantId)).toHaveLength(1);
  });

  it("cliente e equipe disputam pela mesma regra", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    const people = await visitors(business, 10);
    const answers = await Promise.all([
      ...people.map((who) =>
        call(bookByCustomer, "POST", { ...who, body: priced(business, "10:00") }),
      ),
      ...people.map(() => call(bookByStaff, "POST", { cookie, body: wanted(business, "10:00") })),
    ]);
    expectWinners(answers, 1, slot("10:00"));
    expect(await active(business.tenantId)).toHaveLength(1);
  });

  it("horários que se cruzam contam como o mesmo", async () => {
    const business = await createOpenBusiness();
    const people = await visitors(business, 12);
    const answers = await Promise.all(
      people.map((who, index) =>
        call(bookByCustomer, "POST", {
          ...who,
          body: priced(business, index % 2 ? "10:00" : "10:15"),
        }),
      ),
    );
    expect(answers.filter(({ status }) => status === 201)).toHaveLength(1);
    expect(await active(business.tenantId)).toHaveLength(1);
  });

  it("com 'qualquer profissional', entram tantos quantos atendem, um com cada", async () => {
    const business = await createOpenBusiness({ professionals: 3 });
    const people = await visitors(business, 20);
    const answers = await Promise.all(
      people.map((who) =>
        call(bookByCustomer, "POST", { ...who, body: priced(business, "10:00") }),
      ),
    );
    expectWinners(answers, 3, slot("10:00"));
    const hosts = (await active(business.tenantId)).map(({ professionalId }) => professionalId);
    expect(new Set(hosts).size).toBe(3);
  });

  it("clique repetido dez vezes ao mesmo tempo marca uma vez só", async () => {
    const business = await createOpenBusiness();
    const who = await visit(business);
    const click = { ...who, key: "mesmo-clique", body: priced(business, "10:00") };
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => call(bookByCustomer, "POST", click)),
    );
    expect(answers.map(({ status }) => status)).toEqual(Array(10).fill(201));
    expect(new Set(answers.map(({ body }) => body.appointment.id)).size).toBe(1);
    expect(await active(business.tenantId)).toHaveLength(1);
  });

  it("o mesmo telefone em oito abas vira um cliente só", async () => {
    // Um profissional por aba: a fila da agenda não ajuda quem está cadastrando o cliente.
    const business = await createOpenBusiness({ professionals: 8 });
    const who = await visit(business);
    const answers = await Promise.all(
      business.team.map(({ id }) =>
        call(bookByCustomer, "POST", {
          ...who,
          body: { ...priced(business, "10:00"), professionalId: id },
        }),
      ),
    );
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([201]));
    const { tenantId } = business;
    expect(await adminDb.customer.count({ where: { tenantId, phone: who.phone } })).toBe(1);
  });
});

describe("remarcações simultâneas", () => {
  /** Clientes com horário marcado a partir das 13:00, um depois do outro. */
  async function booked(business: OpenBusinessFixture, count: number) {
    return Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const who = await visit(business);
        const customer = await createCustomer(business.tenantId, { phone: who.phone });
        const startsAt = addMinutes(at("13:00", DAY), index * 30);
        const { id } = await adminDb.appointment.create({
          data: { ...appointmentData(business, { startsAt }), customerId: customer.id },
        });
        return { ...who, params: { ...who.params, id } };
      }),
    );
  }

  it("para o mesmo horário: um muda, e os outros ficam onde estavam", async () => {
    const business = await createOpenBusiness();
    const people = await booked(business, 8);
    const answers = await Promise.all(
      people.map((who) =>
        call(rescheduleByCustomer, "POST", { ...who, body: { startsAt: slot("10:00") } }),
      ),
    );
    expectWinners(answers, 1, slot("10:00"));

    const stored = await adminDb.appointment.findMany({ where: { tenantId: business.tenantId } });
    const byStatus = (status: string) => stored.filter((row) => row.status === status).length;
    expect({ moved: byStatus("rescheduled"), valid: byStatus("confirmed") }).toEqual({
      moved: 1,
      valid: 8,
    });
  });

  it("trocar de lugar um com o outro não trava nenhum dos dois", async () => {
    const business = await createOpenBusiness({ professionals: 2 });
    const cookie = await signIn(business.tenantId);
    const [one, other] = business.team.map(({ id }) => id);
    const startsAt = at("10:00", DAY);
    for (let round = 0; round < 5; round++) {
      const pair = await Promise.all(
        [one, other].map((professionalId) =>
          adminDb.appointment.create({
            data: appointmentData(business, { startsAt, professionalId }),
          }),
        ),
      );
      // Cada um quer a agenda do outro, em outro horário: as duas travas, em ordem oposta.
      const answers = await Promise.all(
        pair.map(({ id, professionalId }) =>
          call(rescheduleByStaff, "POST", {
            cookie,
            params: { id },
            body: {
              startsAt: slot("15:00"),
              professionalId: professionalId === one ? other : one,
            },
          }),
        ),
      );
      expect(answers.map(({ status }) => status)).toEqual([201, 201]);
      await adminDb.appointment.updateMany({
        where: { tenantId: business.tenantId },
        data: { status: "cancelled" },
      });
    }
  });

  it("cancelar e remarcar o mesmo agendamento: vale um dos dois, nunca meio de cada", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    for (let round = 0; round < 5; round++) {
      const { id } = await adminDb.appointment.create({
        data: appointmentData(business, { startsAt: at("10:00", DAY) }),
      });
      const params = { id };
      const [cancelled, moved] = await Promise.all([
        call(cancelByStaff, "POST", { cookie, params }),
        call(rescheduleByStaff, "POST", { cookie, params, body: { startsAt: slot("11:00") } }),
      ]);
      const outcome = [cancelled.status, moved.status].join();
      expect(["200,409", "409,201"]).toContain(outcome);
      expect(await active(business.tenantId)).toHaveLength(outcome === "200,409" ? 0 : 1);
      await adminDb.appointment.updateMany({
        where: { tenantId: business.tenantId, status: "confirmed" },
        data: { status: "cancelled" },
      });
    }
  });
});

describe("outras disputas pela mesma agenda", () => {
  it("aceitar a oferta e marcar pelo link ao mesmo tempo: um fica com o horário", async () => {
    const business = await createOpenBusiness();
    const { tenantId, service, professional } = business;
    const waiting = await visit(business);
    const customer = await createCustomer(tenantId, { phone: waiting.phone });
    const entry = await adminDb.waitlistEntry.create({
      data: {
        tenantId,
        customerId: customer.id,
        serviceId: service.id,
        status: "offered",
        earliestAt: at("10:00", DAY),
        latestAt: at("10:30", DAY),
      },
    });
    const offer = await adminDb.waitlistOffer.create({
      data: {
        tenantId,
        entryId: entry.id,
        professionalId: professional.id,
        startsAt: at("10:00", DAY),
        endsAt: at("10:30", DAY),
        expiresAt: addMinutes(new Date(), 30),
      },
    });
    const others = await visitors(business, 5);
    const answers = await Promise.all([
      call(accept, "POST", {
        ...waiting,
        params: { ...waiting.params, id: offer.id },
        body: { expectedPriceCents: service.priceCents },
      }),
      ...others.map((who) =>
        call(bookByCustomer, "POST", { ...who, body: priced(business, "10:00") }),
      ),
    ]);
    expectWinners(answers, 1, slot("10:00"));
    expect(await active(tenantId)).toHaveLength(1);
  });

  it("bloquear e marcar ao mesmo tempo: ou o cliente é recusado, ou aparece na lista", async () => {
    const business = await createOpenBusiness();
    const cookie = await signIn(business.tenantId);
    for (const clock of ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00"]) {
      const who = await visit(business);
      const until = addMinutes(at(clock, DAY), 60).toISOString();
      const [booked, blocked] = await Promise.all([
        call(bookByCustomer, "POST", { ...who, body: priced(business, clock) }),
        call(block, "POST", {
          cookie,
          body: { professionalId: null, startsAt: slot(clock), endsAt: until },
        }),
      ]);
      expect(blocked.status).toBe(201);
      const caught = blocked.body.affected.map(({ id }: { id: string }) => id);
      if (booked.status === 201) expect(caught).toEqual([booked.body.appointment.id]);
      else expect([booked.status, caught]).toEqual([409, []]);
    }
  });
});
