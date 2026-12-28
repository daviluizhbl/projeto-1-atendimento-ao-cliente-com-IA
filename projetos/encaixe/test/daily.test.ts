import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOSEN } from "../src/chosen.ts";
import { dateOf, draw, gameOf, levelOf, numberOf, tryDay, WEEK, type Game } from "../src/daily.ts";
import { applied, hintFor } from "../src/hint.ts";
import { type Places } from "../src/puzzle.ts";
import { between, randomFrom } from "../../comum/sorteio.ts";
import { rate } from "../src/reason.ts";
import { hasOneSolution, samePlace, samePlaces } from "../src/search.ts";
import { message } from "../src/words.ts";

const games: Game[] = CHOSEN.map((attempt, index) => {
  const game = tryDay(index + 1, attempt);
  assert.ok(game, `o sorteio do jogo ${index + 1} não serve mais: rode tools/choose.ts`);
  return game;
});

void test("há jogo escolhido para mais de um ano", () => {
  assert.ok(CHOSEN.length >= 400);
});

void test("cada jogo tem uma solução só, e dá para achar sem adivinhar", () => {
  for (const [index, { puzzle, level }] of games.entries()) {
    assert.ok(hasOneSolution(puzzle), `jogo ${index + 1}`);
    const rating = rate(puzzle);
    assert.ok(rating && level.suits(rating), `jogo ${index + 1}: ${JSON.stringify(rating)}`);
    assert.equal(level, levelOf(index + 1));
  }
});

void test("nenhum recado sobra: tirar qualquer um abre outra solução", () => {
  for (const [index, { puzzle }] of games.entries()) {
    // Um em cada sete dias, para o teste caber em poucos segundos e passar por todos os níveis.
    if (index % 8 !== 0) continue;
    for (const [from, { clues }] of puzzle.orders.entries()) {
      for (const clue of clues) {
        const orders = puzzle.orders.map((order, at) =>
          at === from ? { ...order, clues: order.clues.filter((each) => each !== clue) } : order,
        );
        assert.ok(!hasOneSolution({ ...puzzle, orders }), `jogo ${index + 1}, ${from}`);
      }
    }
  }
});

void test("em um jogo, ninguém repete a frase do outro", () => {
  for (const [index, { puzzle, theme }] of games.entries()) {
    const said = puzzle.orders.map((_order, order) => message(puzzle, order, theme.hasOwners));
    // Com quem e com que hora mudam: a frase é a mesma se só isso muda.
    const names = [...puzzle.staff, ...puzzle.orders].map(({ name }) => name).join("|");
    const shapes = said.flatMap((text) =>
      text
        .replaceAll(new RegExp(`\\b[oa] (${names})\\b`, "g"), "o Fulano")
        .replaceAll(/d[oa] Fulano/g, "do Fulano")
        .replaceAll(/\d+h(30)?/g, "9h"),
    );
    assert.equal(new Set(shapes).size, shapes.length, `jogo ${index + 1}: ${said.join(" / ")}`);
  }
});

void test("as dicas levam da agenda vazia até a solução, um passo certo por vez", () => {
  for (const [index, { puzzle, solution }] of games.entries()) {
    let places: Places = puzzle.orders.map(() => null);
    while (places.includes(null)) {
      const hint = hintFor(puzzle, places, solution);
      assert.ok(hint?.at, `jogo ${index + 1}`);
      assert.equal(places[hint.order], null);
      assert.ok(samePlace(hint.at, solution[hint.order]), `jogo ${index + 1}: ${hint.text}`);
      // Dica sem motivo só vale quando o motivo está à vista.
      if (hint.text.includes("qualquer outro lugar")) assert.ok(hint.reasons.length > 0);
      places = applied(places, hint);
    }
    assert.ok(samePlaces(places, solution));
    assert.equal(hintFor(puzzle, places, solution), null);
  }
});

void test("com alguém no lugar errado, a dica manda tirar, e não encaixar", () => {
  const random = randomFrom(5);
  let withReason = 0;
  for (const { puzzle, solution } of games.slice(0, 120)) {
    const order = between(random, 0, puzzle.orders.length - 1);
    const size = puzzle.orders[order]?.size ?? 0;
    const wrong = puzzle.staff
      .flatMap((_person, column) =>
        Array.from({ length: puzzle.slots - size + 1 }, (_slot, slot) => ({ column, slot })),
      )
      .filter((at) => !samePlace(at, solution[order]))
      .find(({ column, slot }) =>
        Array.from({ length: size }, (_step, more) => slot + more).every(
          (each) => !puzzle.busy[column]?.includes(each),
        ),
      );
    if (!wrong) continue;
    const places = puzzle.orders.map((_order, index) => (index === order ? wrong : null));
    const hint = hintFor(puzzle, places, solution);
    assert.equal(hint?.order, order);
    assert.equal(hint?.at, null);
    withReason += hint?.reasons.length ? 1 : 0;
  }
  assert.ok(withReason > 60, `só ${withReason} explicadas`);
});

void test("o número do jogo segue o calendário de quem joga", () => {
  assert.equal(numberOf(new Date(2026, 11, 1)), 1);
  assert.equal(numberOf(new Date(2026, 11, 1, 23, 59)), 1);
  assert.equal(numberOf(new Date(2026, 11, 2, 0, 0)), 2);
  assert.equal(numberOf(new Date(2027, 11, 1)), 366);
  for (let number = 1; number < 900; number += 1) assert.equal(numberOf(dateOf(number)), number);
});

void test("a semana começa fácil e termina difícil", () => {
  const monday = numberOf(new Date(2026, 11, 7));
  const names = Array.from({ length: 7 }, (_day, day) => levelOf(monday + day).name);
  assert.deepEqual(names, [
    ...["fácil", "leve", "médio", "firme"],
    ...["difícil", "muito difícil", "grande"],
  ]);
});

void test("depois do último dia escolhido o jogo continua, e é igual para todo mundo", () => {
  const after = CHOSEN.length + 3;
  const [one, other] = [gameOf(after, CHOSEN), gameOf(after, CHOSEN)];
  assert.deepEqual(one.puzzle, other.puzzle);
  assert.ok(hasOneSolution(one.puzzle));
});

void test("o treino tem jogo de todos os níveis", () => {
  const random = randomFrom(99);
  for (const level of WEEK) {
    let game: Game | null = null;
    for (let attempt = 0; !game && attempt < 3_000; attempt += 1) game = draw(level, random);
    assert.ok(game, level.name);
  }
});
