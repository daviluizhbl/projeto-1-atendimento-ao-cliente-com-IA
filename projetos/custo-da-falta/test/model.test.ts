import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chanceToNotice,
  emptyOf,
  logGamma,
  lossOf,
  lossRange,
  marginOf,
  missedChances,
  missedRange,
  normalCdf,
  periodsToNotice,
  recovered,
  worthwhileFrom,
  type Business,
} from "../src/model.ts";
import { CUTS, RATES, REMINDER_CUT, REMINDER_CUT_MIDDLE } from "../src/research.ts";

const SALON: Business = { booked: 240, missed: 10, filled: 1, price: 60, saved: 0.4 };

const near = (actual: number, expected: number, tolerance: number, what: string): void => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, esperado ${expected}`);
};

void test("a falta leva o que sobraria do atendimento, e não o preço inteiro", () => {
  assert.equal(marginOf(SALON), 36);
  assert.equal(emptyOf(SALON), 9);
  assert.equal(lossOf(SALON), 324);
});

void test("falta preenchida não conta, nem que se preencha mais do que faltou", () => {
  assert.equal(lossOf({ ...SALON, filled: 10 }), 0);
  assert.equal(lossOf({ ...SALON, filled: 30 }), 0);
});

void test("o lembrete devolve a parte que a pesquisa diz, e nada se ninguém falta", () => {
  const back = recovered(SALON, REMINDER_CUT);
  near(back.low, 58.32, 1e-9, "mínimo");
  near(back.high, 103.68, 1e-9, "máximo");
  assert.deepEqual(recovered({ ...SALON, missed: 0, filled: 0 }, REMINDER_CUT), {
    low: 0,
    high: 0,
  });
});

void test("o lembrete se paga a partir de uma falta a cada tantos marcados", () => {
  // Cada cadeira vazia leva 36 reais, e 1 em cada 10 faltas é preenchida: evitar uma vale 32,40.
  // Com um lembrete a 4 centavos e 25% de queda, uma falta em 202,5.
  near(worthwhileFrom(SALON, 0.25, 0.04) ?? 0, 202.5, 1e-9, "um em");
  near(worthwhileFrom({ ...SALON, filled: 0 }, 0.25, 0.04) ?? 0, 225, 1e-9, "sem preencher");
  assert.equal(worthwhileFrom({ ...SALON, filled: 10 }, 0.25, 0.04), null);
  assert.equal(worthwhileFrom({ ...SALON, price: 0 }, 0.25, 0.04), null);
  assert.equal(worthwhileFrom({ ...SALON, price: 0.1 }, 0.25, 0.04), null);
});

void test("se paga a partir da taxa que a página diz, e só dela", () => {
  const random = randomFrom(7);
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  for (let round = 0; round < 3_000; round += 1) {
    const booked = between(1, 2_000);
    const missed = between(0, Math.min(booked, 60));
    const business = {
      ...{ booked, missed, filled: between(0, missed) },
      ...{ price: between(1, 300), saved: between(0, 100) / 100 },
    };
    const { low } = recovered(business, { low: 0.25, high: 0.25 });
    const from = worthwhileFrom(business, 0.25, 0.04);
    const isWorthIt = from !== null && missed > 0 && booked / missed < from;
    assert.equal(low - booked * 0.04 > 1e-9, isWorthIt, JSON.stringify(business));
  }
});

void test("logaritmo da gama confere com o fatorial e com a raiz de pi", () => {
  near(logGamma(1), 0, 1e-12, "1");
  near(logGamma(6), Math.log(120), 1e-11, "6");
  near(logGamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-12, "0,5");
  let factorial = 0;
  for (let n = 2; n <= 3_000; n += 1) factorial += Math.log(n);
  near(logGamma(3_001) / factorial, 1, 1e-11, "3.001");
});

/** A mesma faixa por outro caminho: cada probabilidade a partir da anterior, sem gama. */
function rangeByRecurrence({ booked: n, missed }: Business, coverage: number) {
  const [a, b] = [missed + 0.5, n - missed + 0.5];
  let chance = 1;
  for (let i = 0; i < n; i += 1) chance *= (b + i) / (a + b + i);
  const tail = (1 - coverage) / 2;
  let [below, low] = [0, -1];
  for (let k = 0; k <= n; k += 1) {
    below += chance;
    if (low === -1 && below > tail) low = k;
    if (below >= 1 - tail) return { low, high: k };
    chance *= ((n - k) * (k + a)) / ((k + 1) * (n - k - 1 + b));
  }
  return { low, high: n };
}

void test("a faixa do próximo mês confere com a conta feita por outro caminho", () => {
  for (const [booked, missed] of [
    [240, 10],
    [240, 0],
    [40, 10],
    [12, 12],
    [600, 150],
    [1_000, 3],
  ] as const) {
    const business = { ...SALON, booked, missed };
    for (const coverage of [0.8, 0.95]) {
      assert.deepEqual(
        missedRange(business, coverage),
        rangeByRecurrence(business, coverage),
        `${missed} de ${booked}, ${coverage}`,
      );
    }
  }
});

void test("a faixa contém a contagem de agora, e se alarga com mais confiança", () => {
  const [usual, wide] = [missedRange(SALON, 0.8), missedRange(SALON, 0.95)];
  assert.ok(usual.low < 10 && usual.high > 10);
  assert.ok(wide.low <= usual.low && wide.high >= usual.high);
  assert.deepEqual(missedRange({ ...SALON, booked: 0, missed: 0 }), { low: 0, high: 0 });
});

void test("as chances somam 1, e a média delas é a taxa de agora", () => {
  const chances = missedChances(SALON);
  near(
    chances.reduce((sum, chance) => sum + chance, 0),
    1,
    1e-9,
    "soma",
  );
  const mean = chances.reduce((sum, chance, count) => sum + chance * count, 0);
  near(mean, (240 * 10.5) / 241, 1e-6, "média");
});

void test("a faixa em dinheiro segue a das faltas, com a mesma parte preenchida", () => {
  const { low, high } = missedRange(SALON);
  const money = lossRange(SALON);
  near(money.low, low * 0.9 * 36, 1e-9, "mínimo");
  near(money.high, high * 0.9 * 36, 1e-9, "máximo");
  assert.ok(money.low < lossOf(SALON) && lossOf(SALON) < money.high);
  assert.equal(lossRange({ ...SALON, missed: 0, filled: 0 }).low, 0);
});

void test("a curva normal confere com os valores de tabela", () => {
  for (const [z, area] of [
    [0, 0.5],
    [1, 0.8413447],
    [1.959964, 0.975],
    [-1.644854, 0.05],
    [3, 0.9986501],
  ] as const) {
    near(normalCdf(z), area, 2e-7, `z = ${z}`);
  }
});

void test("quem espera o tempo certo tem 80% de chance de notar", () => {
  for (const [booked, missed] of [
    [240, 10],
    [400, 100],
    [120, 30],
  ] as const) {
    const business = { ...SALON, booked, missed };
    const periods = periodsToNotice(business, REMINDER_CUT_MIDDLE) ?? 0;
    near(chanceToNotice(business, REMINDER_CUT_MIDDLE, periods), 0.8, 0.001, `${missed}/${booked}`);
  }
  assert.equal(periodsToNotice({ ...SALON, missed: 0 }, 0.25), null);
  assert.equal(chanceToNotice({ ...SALON, missed: 0 }, 0.25, 12), 0);
});

/** Sorteio que se repete (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

void test("a chance de notar confere com a de quem faz o teste milhares de vezes", () => {
  const random = randomFrom(2026);
  const business = { ...SALON, booked: 300, missed: 60 };
  const [periods, cut, rounds] = [3, 0.25, 4_000];
  const people = business.booked * periods;
  const missedIn = (rate: number) => {
    let missed = 0;
    for (let i = 0; i < people; i += 1) if (random() < rate) missed += 1;
    return missed / people;
  };
  let noticed = 0;
  for (let round = 0; round < rounds; round += 1) {
    const [before, after] = [missedIn(0.2), missedIn(0.2 * (1 - cut))];
    const spread = Math.sqrt((before * (1 - before) + after * (1 - after)) / people);
    if ((before - after) / spread > 1.959964) noticed += 1;
  }
  near(chanceToNotice(business, cut, periods), noticed / rounds, 0.02, "chance");
});

void test("todo número da pesquisa tem fonte, faixa coerente e ressalva", () => {
  for (const { who, rate, source, note } of RATES) {
    assert.ok(rate.low > 0 && rate.low <= rate.high && rate.high < 100, who);
    assert.ok(source.url.startsWith("https://") && source.name !== "" && note !== "", who);
  }
  for (const { what, cut, margin, source, note } of CUTS) {
    assert.ok(cut > 0 && cut < 1, what);
    if (margin) assert.ok(margin.low < cut && cut < margin.high, what);
    assert.ok(source.url.startsWith("https://") && source.name !== "" && note !== "", what);
  }
});

void test("cada endereço leva a um estudo só, e cada estudo tem um endereço só", () => {
  const sources = [...RATES, ...CUTS].map(({ source }) => source);
  for (const { name, url } of sources) {
    const names = new Set(sources.filter((other) => other.url === url).map((other) => other.name));
    const urls = new Set(sources.filter((other) => other.name === name).map((other) => other.url));
    assert.deepEqual([[...names], [...urls]], [[name], [url]]);
  }
});
