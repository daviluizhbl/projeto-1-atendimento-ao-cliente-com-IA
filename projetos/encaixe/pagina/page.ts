import { count } from "../../comum/numero.ts";
import { escaped, find, say } from "../../comum/pagina.ts";
import { CHOSEN } from "../src/chosen.ts";
import {
  dateOf,
  draw,
  gameOf,
  levelOf,
  numberOf,
  WEEK,
  type Game,
  type Level,
} from "../src/daily.ts";
import { hintFor, type Hint } from "../src/hint.ts";
import {
  follow,
  hintsIn,
  hold,
  marksOf,
  newPlay,
  put,
  release,
  restart,
  standingOf,
  startAt,
  take,
  told,
  undo,
  type Mark,
  type Play,
} from "../src/play.ts";
import { broken, type Place } from "../src/puzzle.ts";
import { randomFrom } from "../../comum/sorteio.ts";
import { hintsUsed, shared, spent, streakOf, withDone } from "../src/record.ts";
import { tilingsFor, type Tiling } from "../src/tiles.ts";
import { capital, complaint, lasting, message, of, orderAt, placeName, the } from "../src/words.ts";
import {
  buildBoard,
  cellFrom,
  currentCell,
  focusCell,
  measure,
  nextCell,
  pieceSvg,
  showBoard,
  showShadow,
} from "./board.ts";
import { readHistory, readPlay, writeHistory, writePlay } from "./store.ts";

/** O jogo que está na tela. */
interface Session {
  /** O número do jogo do dia. Nulo no treino. */
  number: number | null;
  game: Game;
  tilings: Tiling[];
  play: Play;
  seconds: number;
  hint: Hint | null;
  isOver: boolean;
  /** O que dizer do último toque, no lugar da situação da agenda. */
  words: string | null;
}

let today = numberOf(new Date());
let session = sessionOf(today, gameOf(today, CHOSEN));
/** O mês que aparece em "Outros dias", contado a partir de dezembro de 2026. */
let month = 0;

function sessionOf(number: number | null, game: Game): Session {
  const saved = number === null ? null : readPlay(number, game.puzzle);
  const isDone = number !== null && readHistory().has(number);
  let play = saved?.play ?? newPlay(game.puzzle);
  // Fechado há muito tempo, a partida já saiu do aparelho, mas o painel continua pronto.
  if (isDone && !saved) play = { ...play, places: game.solution };
  return {
    ...{ number, game, play },
    tilings: tilingsFor(number ?? Math.round(performance.now()), game.puzzle.orders.length),
    seconds: saved?.seconds ?? 0,
    ...{ hint: null, words: null },
    isOver: standingOf(game.puzzle, play.places).isSolved,
  };
}

// ─── O que se lê ────────────────────────────────────────────────────────────

const dayName = (number: number, options: Intl.DateTimeFormatOptions): string =>
  dateOf(number).toLocaleDateString("pt-BR", options);

const titleOf = ({ number, game }: Session): string =>
  number === null ? `Treino, nível ${game.level.name}` : `Nº ${number}, nível ${game.level.name}`;

/** A situação da agenda, quando o último toque não pede outra frase. */
function standingWords({ game: { puzzle }, play }: Session): string {
  const { held, places } = play;
  if (held !== null) {
    const who = orderAt(puzzle, held);
    return places[held]
      ? `Toque no novo horário ${of(who)}.`
      : `Toque no horário em que ${the(who)} começa.`;
  }
  const { waiting, upset } = standingOf(puzzle, places);
  if (waiting === places.length) return "Toque em um pedido e depois no horário.";
  if (waiting > 0) return waiting === 1 ? "Falta 1 pedido." : `Faltam ${waiting} pedidos.`;
  return `Todos têm horário, mas ${count(upset.length, "pedido foi contrariado", "pedidos foram contrariados")}.`;
}

/** A primeira queixa que não existia antes do último toque. */
function newComplaint({ game: { puzzle } }: Session, before: Play, after: Play): string | null {
  const { upset } = standingOf(puzzle, before.places);
  for (const order of standingOf(puzzle, after.places).upset) {
    const [clue] = broken(puzzle, after.places, order);
    if (clue && !upset.includes(order)) return complaint(puzzle, order, clue);
  }
  return null;
}

// ─── Os pedidos ─────────────────────────────────────────────────────────────

/** De quantos azulejos é a largura da amostra ao lado do pedido. */
const SAMPLE = 3;

function buildCards({ game: { puzzle, theme }, tilings }: Session): void {
  find("cards").innerHTML = puzzle.orders
    .map((order, index) => {
      const tiling = tilings[index];
      return `<li><button type="button" class="card" id="card-${index}" data-order="${index}" aria-pressed="false">
        <span class="sample" style="--size:${order.size}">${tiling ? pieceSvg(tiling, SAMPLE, order.size) : ""}${lasting(order.size)}</span>
        <span class="who"><b>${escaped(order.name)}</b> ${escaped(order.service)}</span>
        <span class="says">${escaped(message(puzzle, index, theme.hasOwners))}</span>
        <span class="where"></span>
        <span class="upset"></span>
      </button></li>`;
    })
    .join("");
}

const cardOf = (order: number): HTMLElement => find(`card-${order}`);

function showCards({ game: { puzzle }, play, hint }: Session): void {
  for (const order of puzzle.orders.keys()) {
    const card = cardOf(order);
    const at = play.places[order];
    const [clue] = broken(puzzle, play.places, order);
    card.setAttribute("aria-pressed", String(play.held === order));
    card.classList.toggle("is-placed", !!at);
    card.classList.toggle("is-upset", !!clue);
    card.classList.toggle("is-hinted", hint?.order === order);
    const [where, upset] = [card.querySelector(".where"), card.querySelector(".upset")];
    if (where) where.textContent = at ? capital(placeName(puzzle, at)) : "";
    if (upset) upset.textContent = clue ? complaint(puzzle, order, clue) : "";
  }
}

// ─── O resultado ────────────────────────────────────────────────────────────

const MARKS: Record<Mark, string> = {
  first: "de primeira",
  later: "depois de mudar",
  hint: "com dica",
};

/** O tempo e as dicas desta partida ou, se ela já saiu do aparelho, os que ficaram no histórico. */
function doneOf({ number, play, seconds }: Session): { seconds: number; hints: number } {
  const past = number === null || play.settled.length ? undefined : readHistory().get(number);
  return past ?? { seconds, hints: hintsIn(play) };
}

function timeWords(now: Session): string {
  const { seconds, hints } = doneOf(now);
  return `Você levou ${spent(seconds)}, ${hintsUsed(hints)}.`;
}

function streakWords({ number }: Session): string {
  if (number === null) return "Treino não conta para os dias seguidos.";
  const history = readHistory();
  if (history.get(number)?.on !== number) {
    return "Fechado em outro dia, este não conta para os dias seguidos.";
  }
  const { now, best } = streakOf(history, today);
  if (now < 2) return best > 1 ? `Seu recorde é de ${best} dias seguidos.` : "";
  return now === best
    ? `${now} dias seguidos, seu recorde.`
    : `${now} dias seguidos. Seu recorde é ${best}.`;
}

function untilMidnight(): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const minutes = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
}

const showNext = (): void =>
  say(
    "next",
    session.number === today ? `O próximo jogo sai à meia-noite, em ${untilMidnight()}.` : "",
  );

function showResult(now: Session): void {
  const { hints } = doneOf(now);
  const marks = marksOf(now.play);
  say("result-time", timeWords(now));
  find("result-marks").innerHTML = marks
    .map((mark) => `<li class="mark ${mark}"><span class="sr">${MARKS[mark]}</span></li>`)
    .join("");
  const right = marks.filter((mark) => mark === "first").length;
  say(
    "result-right",
    marks.length === 0
      ? ""
      : hints >= marks.length
        ? "Todos os pedidos vieram de dica."
        : right === marks.length
          ? "Todos os pedidos ficaram certos de primeira."
          : `${right} de ${marks.length} pedidos ficaram certos de primeira.`,
  );
  say("result-streak", streakWords(now));
  say("again", now.number === null ? `Outro de nível ${now.game.level.name}` : "Jogar de novo");
  say("copied", "");
  showNext();
}

// ─── A dica ─────────────────────────────────────────────────────────────────

function showHint({ hint }: Session): void {
  find<HTMLElement>("hint").hidden = !hint;
  if (!hint) return;
  say("hint-text", hint.text);
  find("hint-reasons").innerHTML = hint.reasons
    .map((reason) => `<li>${escaped(reason)}</li>`)
    .join("");
  say("hint-follow", hint.at ? "Encaixar" : "Tirar da agenda");
}

function askHint(): void {
  const { game, play, hint } = session;
  if (hint) return change({ hint: null });
  const next = hintFor(game.puzzle, play.places, game.solution);
  if (next) change({ hint: next, play: told(play, next.order), words: null });
}

// ─── A tela inteira ─────────────────────────────────────────────────────────

/** Troca o que mudou na sessão, guarda e mostra. */
function change(next: Partial<Session>): void {
  const wasOver = session.isOver;
  session = { ...session, ...next };
  session.isOver = standingOf(session.game.puzzle, session.play.places).isSolved;
  if (!session.isOver || wasOver) {
    keep();
    return show();
  }
  finish();
  keep();
  show();
  toBoard();
  // O botão que fechou a agenda pode ter sumido com o resto do jogo: o foco vai para o resultado.
  const focused = document.activeElement;
  if (!focused?.closest("#grid")) find<HTMLElement>("result-title").focus({ preventScroll: true });
}

const keep = (): void => {
  const { number, play, seconds } = session;
  if (number !== null) writePlay(number, { play, seconds });
};

function finish(): void {
  const { number, seconds, play } = session;
  session = { ...session, hint: null, words: null, play: release(play) };
  if (number !== null) {
    writeHistory(withDone(readHistory(), number, { seconds, hints: hintsIn(play), on: today }));
    showDays();
  }
}

function show(): void {
  const { game, play, hint, isOver, words } = session;
  const { puzzle } = game;
  const { upset } = standingOf(puzzle, play.places);
  const target = hint?.at ? { order: hint.order, at: hint.at } : null;
  showBoard({ puzzle, places: play.places, held: play.held, upset, target });
  showCards(session);
  showHint(session);
  find("game").classList.toggle("is-over", isOver);
  find<HTMLElement>("result").hidden = !isOver;
  if (isOver) showResult(session);
  say(
    "status",
    isOver ? `Agenda fechada. ${timeWords(session)}` : (words ?? standingWords(session)),
  );
  find<HTMLElement>("take").hidden = isOver || play.held === null || !play.places[play.held];
  find("undo").setAttribute("aria-disabled", String(play.past.length === 0));
  find("restart").setAttribute("aria-disabled", String(play.places.every((place) => !place)));
}

/** Põe outro jogo na tela. Um que já estava pronto aparece pronto, sem a virada dos azulejos. */
function open(next: Session): void {
  session = next;
  const { number, game } = session;
  const stage = find("game");
  stage.classList.remove("with-names");
  stage.classList.toggle("is-still", session.isOver);
  find("names").setAttribute("aria-pressed", "false");
  find<HTMLElement>("copy-text").hidden = true;
  say(
    "day",
    number === null
      ? "Treino"
      : capital(dayName(number, { weekday: "long", day: "numeric", month: "long" })),
  );
  say(
    "about",
    number === null
      ? `${game.theme.name}, nível ${game.level.name}.`
      : `Jogo nº ${number}. ${game.theme.name}, nível ${game.level.name}.`,
  );
  find<HTMLElement>("back").hidden = number === today;
  buildBoard(game.puzzle, session.tilings);
  buildCards(session);
  show();
  showDays();
}

const openDay = (number: number): void => open(sessionOf(number, gameOf(number, CHOSEN)));

const isCalm = window.matchMedia("(prefers-reduced-motion: reduce)");
const rollTo = (id: string): void =>
  find(id).scrollIntoView({ block: "start", behavior: isCalm.matches ? "auto" : "smooth" });

/** Volta à agenda, se ela não estiver inteira à vista. */
function toBoard(): void {
  const { top, bottom } = find("board").getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) rollTo("game");
}

// ─── As jogadas ─────────────────────────────────────────────────────────────

function act(play: Play, words: string | null = null): void {
  // Uma jogada depois da dica fecha a dica: a agenda de que ela falava já é outra.
  change({ play, hint: null, words: words ?? newComplaint(session, session.play, play) });
}

function tapCell(at: Place): void {
  const { game, play, isOver } = session;
  const { puzzle, solution } = game;
  if (isOver) return;
  const { held, places } = play;
  if (held === null) {
    const order = orderAtCell(at);
    if (order !== null) act(hold(play, order));
    else change({ words: "Toque primeiro no pedido, e depois aqui." });
    return;
  }
  const start = startAt(puzzle, places, held, at);
  if (!start) {
    const order = puzzle.orders[held];
    if (order) {
      change({ words: `${capital(the(order))} precisa de ${lasting(order.size)}, e aí não cabe.` });
    }
    return;
  }
  act(put(puzzle, solution, play, at));
}

function orderAtCell(at: Place): number | null {
  const { game, play } = session;
  const order = play.places.findIndex((place, index) => {
    const size = game.puzzle.orders[index]?.size ?? 0;
    return place?.column === at.column && place.slot <= at.slot && at.slot < place.slot + size;
  });
  return order === -1 ? null : order;
}

function takeHeld(): void {
  const { game, play } = session;
  if (play.held !== null) act(take(game.solution, play, play.held));
}

/** O contorno de onde a peça na mão cairia. */
function aim(at: Place | null): void {
  const { game, play, isOver } = session;
  const { held, places } = play;
  if (isOver || session.hint) return;
  const start = at && held !== null ? startAt(game.puzzle, places, held, at) : null;
  showShadow(start && { ...start, size: game.puzzle.orders[held ?? 0]?.size ?? 1 });
}

const grid = find<HTMLElement>("grid");

grid.addEventListener("click", (event) => {
  const at = cellFrom(event.target);
  if (!at || wasDragged) return;
  focusCell(session.game.puzzle, at);
  tapCell(at);
});

grid.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "touch" && !drag) aim(cellFrom(event.target));
});
grid.addEventListener("pointerleave", () => aim(null));
grid.addEventListener("focusin", () => {
  if (grid.querySelector(":focus-visible")) aim(currentCell());
});

grid.addEventListener("keydown", (event) => {
  const { game, play, isOver } = session;
  const at = cellFrom(event.target);
  if (!at) return;
  const next = nextCell(game.puzzle, at, event);
  if (next) {
    event.preventDefault();
    focusCell(game.puzzle, next);
    aim(currentCell());
    return;
  }
  if (isOver) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    const wasHeld = play.held;
    tapCell(at);
    // Encaixou: o teclado volta para a lista, no próximo pedido sem horário.
    if (wasHeld !== null && session.play.held === null && !session.isOver) focusNextCard();
  } else if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    const order = play.held ?? orderAtCell(at);
    if (order !== null) act(take(game.solution, play, order));
  } else if (event.key === "Escape" && play.held !== null) {
    const { held } = play;
    act(release(play));
    cardOf(held).focus();
  }
});

function focusNextCard(): void {
  const order = session.play.places.indexOf(null);
  if (order !== -1) cardOf(order).focus();
}

find<HTMLElement>("cards").addEventListener("click", (event) => {
  const card = event.target instanceof Element ? event.target.closest<HTMLElement>(".card") : null;
  if (!card || (wasDragged && event.detail > 0) || session.isOver) return;
  act(hold(session.play, Number(card.dataset.order)));
  // Pelo teclado, o passo seguinte é a agenda.
  if (event.detail === 0 && session.play.held !== null) {
    focusCell(session.game.puzzle, session.play.places[session.play.held] ?? currentCell());
  }
});

// ─── Arrastar, com o mouse ou a caneta ──────────────────────────────────────
// No dedo, arrastar é rolar a página. Tudo o que se arrasta também se faz com dois toques.

interface Drag {
  order: number;
  /** Quantas meias horas abaixo do começo da peça ela foi pega. */
  grip: number;
  x: number;
  y: number;
  ghost: HTMLElement | null;
}

let drag: Drag | null = null;
/** O arrasto ainda termina em um clique, que não vale nada. O do teclado (`detail` 0) vale. */
let wasDragged = false;

function dragFrom(event: PointerEvent): Omit<Drag, "x" | "y" | "ghost"> | null {
  const { target } = event;
  const card = target instanceof Element ? target.closest<HTMLElement>(".card") : null;
  if (card) return { order: Number(card.dataset.order), grip: 0 };
  const at = cellFrom(target);
  const order = at && orderAtCell(at);
  if (!at || order === null) return null;
  return { order, grip: at.slot - (session.play.places[order]?.slot ?? at.slot) };
}

/** A meia hora em que a peça começaria com o ponteiro aqui. */
function dropAt({ grip }: Drag, event: PointerEvent): Place | null {
  const at = cellFrom(document.elementFromPoint(event.clientX, event.clientY));
  return at && { column: at.column, slot: Math.max(0, at.slot - grip) };
}

function ghostOf({ order }: Drag): HTMLElement {
  const ghost = document.createElement("div");
  const pieces = find("pieces");
  const { name = "", size = 1 } = session.game.puzzle.orders[order] ?? {};
  const tile = pieces.clientHeight / session.game.puzzle.slots;
  ghost.className = "ghost";
  ghost.textContent = name;
  ghost.style.width = `${pieces.clientWidth / session.game.puzzle.staff.length}px`;
  ghost.style.height = `${size * tile}px`;
  document.body.append(ghost);
  return ghost;
}

find<HTMLElement>("game").addEventListener("pointerdown", (event) => {
  wasDragged = false;
  if (event.pointerType === "touch" || event.button !== 0 || session.isOver) return;
  const from = dragFrom(event);
  if (from) drag = { ...from, x: event.clientX, y: event.clientY, ghost: null };
});

window.addEventListener("pointermove", (event) => {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.ghost = ghostOf(drag);
    wasDragged = true;
    if (session.play.held !== drag.order) act(hold(session.play, drag.order));
  }
  const tile = find("pieces").clientHeight / session.game.puzzle.slots;
  const top = event.clientY - (drag.grip + 0.5) * tile;
  drag.ghost.style.transform = `translate(${event.clientX - drag.ghost.offsetWidth / 2}px, ${top}px)`;
  aim(dropAt(drag, event));
});

function endDrag(event: PointerEvent): void {
  if (!drag) return;
  const { ghost } = drag;
  const at = event.type === "pointerup" ? dropAt(drag, event) : null;
  const wasOnBoard = !!session.play.places[drag.order];
  drag = null;
  ghost?.remove();
  aim(null);
  if (!ghost) return;
  if (at) tapCell(at);
  // Largar fora da agenda tira de lá.
  else if (wasOnBoard && event.type === "pointerup") takeHeld();
  if (session.play.held !== null && !at) act(release(session.play));
}
window.addEventListener("pointerup", endDrag);
window.addEventListener("pointercancel", endDrag);

// ─── Os botões ──────────────────────────────────────────────────────────────

const onClick = (id: string, action: () => void): void =>
  find(id).addEventListener("click", action);

onClick("take", takeHeld);
onClick("undo", () => {
  if (session.play.past.length) act(undo(session.game.solution, session.play));
});
onClick("ask", askHint);
onClick("restart", () => {
  const { game, play } = session;
  if (play.places.some(Boolean)) act(restart(game.puzzle, game.solution, play));
});
onClick("hint-close", () => {
  change({ hint: null });
  find<HTMLElement>("ask").focus();
});
onClick("hint-follow", () => {
  const { hint, game, play } = session;
  if (!hint) return;
  act(follow(game.solution, play, hint));
  if (!session.isOver) find<HTMLElement>("ask").focus();
});
onClick("back", () => {
  openDay(today);
  toBoard();
});
onClick("names", () => {
  const isOn = find("game").classList.toggle("with-names");
  find("names").setAttribute("aria-pressed", String(isOn));
});
onClick("again", () => {
  const { number, game, tilings } = session;
  if (number === null) return void train(game.level);
  writePlay(number, null);
  open({ ...sessionOf(null, game), number, tilings });
  toBoard();
});
onClick("copy", () => {
  void copyResult();
});

async function copyResult(): Promise<void> {
  const text = shared(`Encaixe. ${titleOf(session)}`, marksOf(session.play), doneOf(session));
  const field = find<HTMLTextAreaElement>("copy-text");
  try {
    await navigator.clipboard.writeText(text);
    say("copied", "Copiado.");
  } catch {
    // Sem permissão para copiar, o texto aparece já selecionado.
    field.hidden = false;
    field.value = text;
    field.select();
    say("copied", "Copie o texto abaixo.");
  }
}

// ─── Outros dias ────────────────────────────────────────────────────────────

const monthStart = (offset: number): Date => new Date(2026, 11 + offset, 1);
const monthOf = (number: number): number => {
  const date = dateOf(number);
  return (date.getFullYear() - 2026) * 12 + date.getMonth() - 11;
};
const monthName = (offset: number, year: boolean): string =>
  monthStart(offset).toLocaleDateString("pt-BR", {
    month: "long",
    ...(year ? { year: "numeric" } : {}),
  });

/** O azulejo de um dia fechado: quatro peças, sorteadas pelo número dele. */
const dayTile = (number: number): string => {
  const [tiling] = tilingsFor(number * 31, 1);
  return tiling ? pieceSvg(tiling, 2, 2) : "";
};

function showDays(): void {
  const history = readHistory();
  const first = monthStart(month);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const blanks = "<span></span>".repeat(first.getDay());
  const cells = Array.from({ length: days }, (_day, index) => {
    const number = numberOf(new Date(first.getFullYear(), first.getMonth(), index + 1));
    const done = history.get(number);
    const state =
      number > today ? "ainda não saiu" : done ? `fechado em ${spent(done.seconds)}` : "em aberto";
    const label = `${dayName(number, { weekday: "long", day: "numeric", month: "long" })}, nível ${levelOf(number).name}: ${state}`;
    const names = [
      ...(done ? ["is-done"] : []),
      ...(number === today ? ["is-today"] : []),
      ...(number === session.number ? ["is-open"] : []),
    ];
    return `<button type="button" class="day ${names.join(" ")}" data-number="${number}" aria-label="${label}"${number > today ? " disabled" : ""}${number === session.number ? ' aria-current="true"' : ""}>${done ? dayTile(number) : ""}<span>${index + 1}</span></button>`;
  });
  find("wall").innerHTML = blanks + cells.join("");
  say("month", capital(monthName(month, true)));
  for (const [id, offset] of [
    ["month-before", month - 1],
    ["month-after", month + 1],
  ] as const) {
    const button = find<HTMLElement>(id);
    button.hidden = offset < 0 || offset > monthOf(today);
    button.textContent = capital(monthName(offset, false));
  }
}

find("wall").addEventListener("click", (event) => {
  const day = event.target instanceof Element ? event.target.closest<HTMLElement>(".day") : null;
  if (!day) return;
  openDay(Number(day.dataset.number));
  toBoard();
});
onClick("month-before", () => {
  month -= 1;
  showDays();
});
onClick("month-after", () => {
  month += 1;
  showDays();
});

// ─── Treino ─────────────────────────────────────────────────────────────────

/** Do mais fácil ao maior: a semana, a começar da segunda. */
const LEVELS = [...WEEK.slice(1), ...WEEK.slice(0, 1)];

find("levels").innerHTML = LEVELS.map(
  ({ name, shape: { columns, orders } }, index) =>
    `<button type="button" data-level="${index}"><b>${capital(name)}</b> ${columns} pessoas, até ${orders} pedidos</button>`,
).join("");

const pause = (): Promise<void> => new Promise((done) => setTimeout(done));

/** Sorteia até sair um jogo do nível pedido, sem travar a página enquanto procura. */
async function train(level: Level): Promise<void> {
  const random = randomFrom(Math.floor(Math.random() * 2 ** 32));
  find("training").setAttribute("aria-busy", "true");
  say("training-status", "Sorteando…");
  let game: Game | null = null;
  let last = performance.now();
  while (!game) {
    game = draw(level, random);
    if (performance.now() - last < 30) continue;
    await pause();
    last = performance.now();
  }
  find("training").removeAttribute("aria-busy");
  say("training-status", "");
  open(sessionOf(null, game));
  toBoard();
}

find("levels").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button") : null;
  const level = LEVELS[Number(button?.dataset.level)];
  if (button && level && !find("training").hasAttribute("aria-busy")) void train(level);
});

// ─── Como se joga, o relógio e o tamanho da tela ────────────────────────────

const help = find<HTMLDetailsElement>("help");
help.open = readHistory().size === 0 && readPlay(today, session.game.puzzle) === null;
onClick("help-close", () => {
  help.open = false;
  toBoard();
});
onClick("open-help", () => {
  help.open = !help.open;
});
onClick("open-days", () => rollTo("days"));

/** O relógio só corre com o jogo à vista, e não conta o tempo de ler como se joga. */
setInterval(() => {
  const { play, isOver } = session;
  const isReading = help.open && play.held === null && play.past.length === 0;
  if (document.hidden || isOver || isReading) return;
  session.seconds += 1;
  if (session.seconds % 10 === 0) keep();
}, 1_000);

/** À meia-noite sai outro jogo. Quem está no meio do de ontem continua nele. */
function turnDay(): void {
  const now = numberOf(new Date());
  if (now === today) return showNext();
  const wasToday = session.number === today;
  const isIdle = session.isOver || session.play.places.every((place) => place === null);
  today = now;
  month = monthOf(today);
  if (wasToday && isIdle) openDay(today);
  else open(session);
}
setInterval(turnDay, 20_000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) keep();
  else turnDay();
});

let width = window.innerWidth;
window.addEventListener("resize", () => {
  // No celular, a barra do navegador some e volta conforme se rola: a agenda não muda por isso.
  if (window.innerWidth === width && window.matchMedia("(hover: none)").matches) return;
  width = window.innerWidth;
  measure(session.game.puzzle, session.tilings);
  show();
});

month = monthOf(today);
open(session);
