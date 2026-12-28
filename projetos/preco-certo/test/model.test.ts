import assert from "node:assert/strict";
import { test } from "node:test";
import { between, pick, randomFrom } from "../../quando/test/random.ts";
import {
  bookingsUntilLoss,
  clientsFor,
  metaCost,
  monthWith,
  ownerInss,
  perClient,
  priceFor,
  readingCost,
  rivalsFor,
  SIMPLES_LIMIT,
  taxRate,
  usageOf,
  type Plan,
} from "../src/model.ts";
import { MODELS, RECEIVING } from "../src/research.ts";

const PLAN: Plan = {
  ...{ price: 100, bookings: 450, byRobot: 0.8, messages: 5, questions: 30, reminders: 2 },
  ...{ model: { input: 1, output: 5 }, reading: { input: 3_000, output: 500 }, dollar: 5 },
  ...{ receiving: { each: 2, share: 0 }, isMetaPaidByClient: false, fixed: 240 },
};

const near = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ""} ${actual} em vez de ${expected}`);

/** Planos sorteados, sempre os mesmos: a conta precisa fechar em qualquer um. */
function* plans(count: number): Generator<{ plan: Plan; clients: number }> {
  const random = randomFrom(20_261_228);
  for (let index = 0; index < count; index += 1) {
    const plan = {
      ...{ price: between(random, 20, 400), bookings: between(random, 1, 3_000) },
      ...{ byRobot: random(), messages: between(random, 1, 9), questions: between(random, 0, 90) },
      ...{ reminders: between(random, 0, 3), dollar: 4 + random() * 3 },
      ...{ model: pick(random, MODELS), receiving: pick(random, RECEIVING) },
      reading: { input: between(random, 500, 9_000), output: between(random, 50, 2_000) },
      isMetaPaidByClient: random() < 0.5,
      fixed: between(random, 0, 900),
    };
    yield { plan, clients: between(random, 1, 300) };
  }
}

void test("o que um negócio usa em um mês", () => {
  const { replies, templates, readings } = usageOf(PLAN);
  // 360 marcam pelo robô, em 5 mensagens, e 135 só perguntam.
  near(replies, 360 * 5 + 135);
  // Dois lembretes para todos, e um código ou aviso para os 90 que não passaram pelo robô.
  near(templates, 450 * 2 + 90);
  near(readings, 360 + 135);
});

void test("as mil primeiras respostas são grátis, e os lembretes não", () => {
  near(metaCost({ replies: 1_000, templates: 0, readings: 0 }), 0);
  near(metaCost({ replies: 1_001, templates: 0, readings: 0 }), 0.035);
  near(metaCost({ replies: 0, templates: 100, readings: 0 }), 3.5);
  near(metaCost(usageOf(PLAN)), (990 + 935) * 0.035);
});

void test("a IA é paga em dólar, por tokens, com IOF", () => {
  // 3.000 × US$ 1 + 500 × US$ 5, por milhão, a R$ 5, mais 3,5%.
  near(readingCost(PLAN), 0.0055 * 5 * 1.035);
});

void test("o imposto do Simples segue a tabela do Anexo III que vale em 2027", () => {
  for (const [year, rate] of [
    [0, 0.06],
    [100_000, 0.06],
    [180_000, 0.06],
    [240_000, (240_000 * 0.112 - 9_360) / 240_000],
    [360_000, 0.086],
    [720_000, 0.1105],
    [1_800_000, 0.1402],
    [4_800_000, 0.194],
  ] as const) {
    near(taxRate(year / 12), rate, `${year}:`);
  }
  // Passar de faixa não faz o imposto dar um salto, até o limite dos estados e municípios.
  for (const year of [180_000, 360_000, 720_000, 1_800_000]) {
    assert.ok(Math.abs(taxRate(year / 12) - taxRate((year + 1) / 12)) < 1e-6, String(year));
  }
});

void test("o INSS do dono vai do salário mínimo ao teto", () => {
  near(ownerInss(0), 0);
  near(ownerInss(500), 1_743 * 0.11);
  near(ownerInss(10_000), 2_800 * 0.11);
  near(ownerInss(100_000), 8_475.55 * 0.11);
});

void test("as partes somam o que entrou, com qualquer plano", () => {
  for (const { plan, clients } of plans(2_000)) {
    for (const split of [monthWith(plan, clients), perClient(plan, clients)]) {
      const { revenue, meta, ai, receiving, taxes, fixed, left } = split;
      near(meta + ai + receiving + taxes + fixed + left, revenue);
      for (const cost of [meta, ai, receiving, taxes, fixed]) assert.ok(cost >= 0);
    }
    near(perClient(plan, clients).left * clients, monthWith(plan, clients).left);
    if (plan.isMetaPaidByClient) assert.equal(monthWith(plan, clients).meta, 0);
  }
});

void test("com quantos assinantes a meta chega: nem um a menos", () => {
  let reached = 0;
  for (const { plan } of plans(300)) {
    for (const goal of [0, 3_000]) {
      const clients = clientsFor(plan, goal);
      if (clients === null) continue;
      reached += 1;
      assert.ok(monthWith(plan, clients).left >= goal);
      if (clients > 1) assert.ok(monthWith(plan, clients - 1).left < goal);
    }
  }
  assert.ok(reached > 200, `só ${reached} casos chegaram à meta`);
  // Quem perde em cada assinante perde mais com mais deles.
  assert.equal(clientsFor({ ...PLAN, price: 20 }, 0), null);
});

void test("achar o número de assinantes pelos trechos dá o mesmo que contar um por um", () => {
  const byCounting = (plan: Plan, goal: number): number | null => {
    for (let clients = 1; plan.price * clients <= SIMPLES_LIMIT / 12; clients += 1) {
      if (monthWith(plan, clients).left >= goal) return clients;
    }
    return null;
  };
  let reached = 0;
  for (const { plan } of plans(150)) {
    for (const goal of [0, 3_000, 40_000]) {
      const found = clientsFor(plan, goal);
      assert.equal(found, byCounting(plan, goal), JSON.stringify({ plan, goal }));
      if (found !== null) reached += 1;
    }
  }
  assert.ok(reached > 100, `${reached} chegaram`);
});

void test("até quantos horários o preço aguenta: o seguinte já dá prejuízo", () => {
  let limited = 0;
  for (const { plan, clients } of plans(300)) {
    const most = bookingsUntilLoss(plan, clients);
    const leftWith = (bookings: number) => perClient({ ...plan, bookings }, clients).left;
    if (most === null) {
      assert.ok(leftWith(20_000) >= 0);
      continue;
    }
    limited += 1;
    assert.ok(leftWith(most + 1) < 0);
    if (most > 0) assert.ok(leftWith(most) >= 0);
  }
  assert.ok(limited > 150, `só ${limited} planos tinham limite`);
});

void test("o preço para sobrar um valor é o menor que deixa esse valor", () => {
  for (const { plan, clients } of plans(300)) {
    for (const wanted of [0, 40, 150]) {
      const price = priceFor(plan, clients, wanted);
      assert.ok(price !== null);
      assert.ok(perClient({ ...plan, price }, clients).left >= wanted);
      if (price > 1) assert.ok(perClient({ ...plan, price: price - 1 }, clients).left < wanted);
    }
  }
});

void test("os concorrentes de cada tamanho de equipe", () => {
  const names = (team: number) => rivalsFor(team).map(({ who, answers }) => `${who} ${answers}`);
  for (const team of [1, 2, 3, 8, 12, 40]) {
    assert.equal(new Set(names(team)).size, names(team).length, "uma linha por empresa e tipo");
    for (const { upTo, total, price } of rivalsFor(team)) {
      assert.ok(upTo === null || upTo >= team);
      assert.ok(total >= price && price > 0);
    }
  }
  const booksy = (team: number) => rivalsFor(team).find(({ who }) => who === "Booksy")?.total;
  near(booksy(1) ?? 0, 99.99);
  near(booksy(3) ?? 0, 139.99);
  // Quem tem IA vem primeiro, do mais barato ao mais caro.
  assert.deepEqual(names(1).slice(0, 2), ["Agenda Fácil ai", "EasyBarber ai"]);
});
