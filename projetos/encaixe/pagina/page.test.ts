import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { CHOSEN } from "../src/chosen.ts";
import { gameOf, numberOf, type Game } from "../src/daily.ts";
import { startAt } from "../src/play.ts";
import { broken, type Place, type Places } from "../src/puzzle.ts";

// A página montada, jogada em um navegador de verdade. Rode com `npm run test:page`.

const PAGE = new URL("./dist/index.html", import.meta.url).href;
const WEDNESDAY = "2026-12-30T10:00:00-03:00";
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(() => browser.close());

const gameAt = (moment: string): Game => gameOf(numberOf(new Date(moment)), CHOSEN);
const cell = ({ column, slot }: Place): string => `#cell-${column}-${slot}`;

/** Abre a página em um momento, em um aparelho novo. Erro no console reprova o teste. */
async function visit(
  moment: string,
  body: (page: Page) => Promise<void>,
  options: BrowserContextOptions = {},
): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    reducedMotion: "reduce",
    ...options,
  });
  const errors: string[] = [];
  const page = await context.newPage();
  page.on("pageerror", ({ message }) => errors.push(message));
  await page.clock.setFixedTime(new Date(moment));
  await page.goto(PAGE);
  await body(page);
  assert.deepEqual(errors, []);
  await context.close();
}

const textOf = async (page: Page, id: string): Promise<string> =>
  (await page.locator(`#${id}`).textContent()) ?? "";
const placed = (page: Page): Promise<number> => page.locator(".piece:not([hidden])").count();
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => document.activeElement?.id ?? "");

/** Encaixa cada pedido no lugar certo, a partir de um deles. */
async function solve(page: Page, { solution }: Game, from = 0): Promise<void> {
  for (const [order, at] of solution.entries()) {
    if (order < from) continue;
    await page.click(`#card-${order}`);
    await page.click(cell(at));
  }
}

void test("mouse: encaixa, pega de novo, tira, desfaz e recomeça", () =>
  visit(WEDNESDAY, async (page) => {
    const { puzzle, solution } = gameAt(WEDNESDAY);
    const at = solution[0];
    assert.ok(at);
    assert.ok(await page.locator("#help").isVisible(), "na primeira visita, a ajuda vem aberta");
    await page.click("#help-close");
    await page.click(cell(at));
    assert.match(await textOf(page, "status"), /^Toque primeiro no pedido/);
    await page.click("#card-0");
    await page.hover(cell(at));
    assert.ok(await page.locator("#shadow").isVisible(), "o contorno mostra onde a peça cai");
    await page.click(cell(at));
    assert.equal(await placed(page), 1);
    assert.equal(await textOf(page, "status"), `Faltam ${puzzle.orders.length - 1} pedidos.`);
    await page.click(cell(at));
    await page.click("#take");
    assert.equal(await placed(page), 0);
    await page.click("#undo");
    assert.equal(await placed(page), 1);
    await page.click("#restart");
    assert.equal(await placed(page), 0);
    await page.click("#undo");
    assert.equal(await placed(page), 1);
  }));

void test("lugar ocupado não aceita, e a frase explica", () =>
  visit(WEDNESDAY, async (page) => {
    const { puzzle } = gameAt(WEDNESDAY);
    await page.click("#help-close");
    await page.click(`#card-${puzzle.orders.findIndex(({ size }) => size === 3)}`);
    const column = puzzle.busy.findIndex((slots) => slots.length > 0);
    await page.click(cell({ column, slot: puzzle.busy[column]?.[0] ?? 0 }));
    assert.match(await textOf(page, "status"), /precisa de 1h30, e aí não cabe\.$/);
    assert.equal(await placed(page), 0);
  }));

void test("quem é contrariado fica marcado na agenda e reclama na lista", () =>
  visit(WEDNESDAY, async (page) => {
    const { puzzle } = gameAt(WEDNESDAY);
    const empty: Places = puzzle.orders.map(() => null);
    const wrong = puzzle.orders.flatMap((_order, order) =>
      puzzle.staff.flatMap((_person, column) => {
        const at = startAt(puzzle, empty, order, { column, slot: puzzle.slots - 1 });
        const places = empty.map((place, index) => (index === order ? at : place));
        return at && broken(puzzle, places, order).length ? [{ order, at }] : [];
      }),
    )[0];
    assert.ok(wrong);
    await page.click("#help-close");
    await page.click(`#card-${wrong.order}`);
    await page.click(cell(wrong.at));
    assert.match(
      (await page.locator(`#piece-${wrong.order}`).getAttribute("class")) ?? "",
      /is-upset/,
    );
    const words = await page.locator(`#card-${wrong.order} .upset`).textContent();
    assert.ok(words);
    assert.equal(await textOf(page, "status"), words);
  }));

void test("arrasta da lista para a agenda, dentro dela e para fora", () =>
  visit(WEDNESDAY, async (page) => {
    const [at] = gameAt(WEDNESDAY).solution;
    assert.ok(at);
    const other = { column: at.column === 2 ? 0 : 2, slot: 5 };
    const middle = async (selector: string): Promise<[number, number]> => {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box);
      return [box.x + box.width / 2, box.y + Math.min(box.height / 2, 14)];
    };
    const drag = async (from: [number, number], to: [number, number]): Promise<void> => {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(from[0] + 12, from[1] + 12);
      await page.mouse.move(...to, { steps: 5 });
      await page.mouse.up();
    };
    const inHand = (): Promise<number> => page.locator('.card[aria-pressed="true"]').count();

    await page.click("#help-close");
    await drag(await middle("#card-0"), await middle(cell(at)));
    assert.equal(await placed(page), 1);
    assert.equal(await inHand(), 0, "o clique que termina o arrasto não pega a peça de novo");
    await drag(await middle(cell(at)), await middle(cell(other)));
    const place = await page
      .locator("#piece-0")
      .evaluate(({ style }) => ["--column", "--slot"].map((name) => style.getPropertyValue(name)));
    assert.deepEqual(place, [String(other.column), String(other.slot)]);
    assert.equal(await inHand(), 0);
    await drag(await middle(cell(other)), [20, 700]);
    assert.equal(await placed(page), 0, "largar fora da agenda tira de lá");
    await page.focus("#card-1");
    await page.keyboard.press("Enter");
    assert.equal(await inHand(), 1, "depois de arrastar, o teclado continua valendo");
  }));

void test("teclado: resolve o jogo inteiro sem tocar no mouse", () =>
  visit(WEDNESDAY, async (page) => {
    const { solution } = gameAt(WEDNESDAY);
    await page.focus("#help-close");
    await page.keyboard.press("Enter");
    await page.focus("#card-0");
    for (let turn = 0; turn < solution.length; turn += 1) {
      const id = await focused(page);
      assert.match(id, /^card-/, "depois de encaixar, o foco vai para o próximo pedido");
      const at = solution[Number(id.slice("card-".length))];
      assert.ok(at);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Control+Home");
      for (let step = 0; step < at.column; step += 1) await page.keyboard.press("ArrowRight");
      for (let step = 0; step < at.slot; step += 1) await page.keyboard.press("ArrowDown");
      assert.equal(`#${await focused(page)}`, cell(at));
      await page.keyboard.press("Enter");
    }
    assert.ok(await page.locator("#result").isVisible());
    assert.match(await textOf(page, "status"), /^Agenda fechada\. Você levou .+, sem dica\.$/);
    assert.equal(
      await textOf(page, "result-right"),
      "Todos os pedidos ficaram certos de primeira.",
    );
  }));

void test("teclado: Esc solta e Delete tira", () =>
  visit(WEDNESDAY, async (page) => {
    const at = gameAt(WEDNESDAY).solution[2];
    assert.ok(at);
    await page.focus("#card-2");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    assert.equal(await focused(page), "card-2");
    assert.equal(await page.locator("#card-2").getAttribute("aria-pressed"), "false");
    await page.click("#card-2");
    await page.click(cell(at));
    await page.focus(cell(at));
    await page.keyboard.press("Delete");
    assert.equal(await placed(page), 0);
  }));

void test("só com as dicas, o jogo chega ao fim", () =>
  visit("2027-01-03T10:00:00-03:00", async (page) => {
    for (let turn = 0; turn < 40 && !(await page.locator("#result").isVisible()); turn += 1) {
      if (!(await page.locator("#hint").isVisible())) await page.click("#ask");
      await page.click("#hint-follow");
    }
    assert.ok(await page.locator("#result").isVisible());
    assert.equal(await textOf(page, "result-right"), "Todos os pedidos vieram de dica.");
  }));

void test("a partida, o resultado e os dias seguidos ficam no aparelho", () =>
  visit(
    WEDNESDAY,
    async (page) => {
      const wednesday = gameAt(WEDNESDAY);
      await page.click("#help-close");
      await solve(page, { ...wednesday, solution: wednesday.solution.slice(0, 3) });
      await page.reload();
      assert.equal(await placed(page), 3);
      assert.equal(await page.locator("#help").isVisible(), false);
      await solve(page, wednesday, 3);
      await page.click("#copy");
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        "Encaixe. Nº 30, nível médio\n🟦🟦🟦🟦🟦🟦🟦🟦🟦\nFechei em 0 s, sem dica.",
      );
      await page.reload();
      assert.ok(await page.locator("#result").isVisible());
      assert.match((await page.locator("#game").getAttribute("class")) ?? "", /is-still/);
      assert.equal(await page.locator(".day.is-done").count(), 1);

      const thursday = "2026-12-31T09:00:00-03:00";
      await page.clock.setFixedTime(new Date(thursday));
      await page.reload();
      assert.equal(await page.locator("#result").isVisible(), false);
      await solve(page, gameAt(thursday));
      assert.equal(await textOf(page, "result-streak"), "2 dias seguidos, seu recorde.");

      await page.click('.day[data-number="28"]');
      await solve(page, gameAt("2026-12-28T09:00:00-03:00"));
      assert.match(await textOf(page, "result-streak"), /não conta para os dias seguidos/);
      await page.click("#back");
      assert.ok(await page.locator("#result").isVisible());
      await page.click("#names");
      assert.ok(await page.locator("#cards").isVisible());
      await page.click("#again");
      assert.equal(await placed(page), 0);
      assert.equal(await page.locator("#result").isVisible(), false);
    },
    { permissions: ["clipboard-read", "clipboard-write"] },
  ));

void test("treino: sorteia no nível pedido e não entra no histórico", () =>
  visit(WEDNESDAY, async (page) => {
    for (const [index, name] of [
      [0, "fácil"],
      [6, "grande"],
    ] as const) {
      await page.click(`#levels button[data-level="${index}"]`);
      await page.waitForFunction(
        (level) => document.querySelector("#about")?.textContent?.endsWith(`nível ${level}.`),
        name,
      );
      assert.equal(await textOf(page, "day"), "Treino");
    }
    for (let turn = 0; turn < 40 && !(await page.locator("#result").isVisible()); turn += 1) {
      if (!(await page.locator("#hint").isVisible())) await page.click("#ask");
      await page.click("#hint-follow");
    }
    assert.match(await textOf(page, "result-streak"), /^Treino não conta/);
    assert.equal(await page.locator(".day.is-done").count(), 0);
  }));

void test("à meia-noite, com a página aberta, sai o jogo novo", () =>
  visit("2026-12-30T23:58:00-03:00", async (page) => {
    const pass = (moment: string): Promise<void> =>
      page.clock
        .setFixedTime(new Date(moment))
        .then(() =>
          page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange"))),
        );
    assert.match(await textOf(page, "about"), /nº 30\./);
    await pass("2026-12-31T00:01:00-03:00");
    assert.match(await textOf(page, "about"), /nº 31\./);
    // No meio de uma partida, o jogo não some da frente de ninguém.
    await page.click("#card-0");
    await page.click(
      cell(gameAt("2026-12-31T10:00:00-03:00").solution[0] ?? { column: 0, slot: 0 }),
    );
    await pass("2027-01-01T00:01:00-03:00");
    assert.match(await textOf(page, "about"), /nº 31\./);
    assert.ok(await page.locator("#back").isVisible());
  }));

void test("toque: joga no celular e termina com o painel à vista", () =>
  visit(
    WEDNESDAY,
    async (page) => {
      await page.tap("#help-close");
      for (const [order, at] of gameAt(WEDNESDAY).solution.entries()) {
        await page.tap(`#card-${order}`);
        await page.tap(cell(at));
      }
      assert.ok(await page.locator("#result").isVisible());
      const box = await page.locator("#board").boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= PHONE.viewport.height);
    },
    PHONE,
  ));

void test("sem onde guardar, o jogo funciona igual", () =>
  visit(WEDNESDAY, async (page) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get: () => {
          throw new Error("bloqueado");
        },
      });
    });
    await page.reload();
    await page.click("#help-close");
    await solve(page, gameAt(WEDNESDAY));
    assert.ok(await page.locator("#result").isVisible());
  }));

void test("nada passa da largura da tela, do celular pequeno ao monitor", async () => {
  for (const width of [320, 360, 639, 640, 768, 1024, 1440]) {
    await visit(
      "2027-01-03T10:00:00-03:00",
      async (page) => {
        const extra = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        assert.ok(extra <= 0, `${fileURLToPath(PAGE)}: passa ${extra} px em ${width}`);
      },
      { viewport: { width, height: 800 } },
    );
  }
});
