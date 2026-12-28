import { escaped, find } from "../../comum/pagina.ts";
import { grid, type Place, type Places, type Puzzle } from "../src/puzzle.ts";
import { tilesOf, type Tiling } from "../src/tiles.ts";
import { busyName, capital, clock, the } from "../src/words.ts";

// A agenda na tela: as meias horas embaixo, que recebem o toque e o teclado, e as peças em cima,
// só para ver.

export interface BoardState {
  puzzle: Puzzle;
  places: Places;
  held: number | null;
  /** Quem foi contrariado. */
  upset: readonly number[];
  /** Para onde a dica manda alguém. */
  target: { order: number; at: Place } | null;
}

/** Quantos azulejos cabem na largura de uma coluna. É isso que os mantém quadrados. */
let across = 1;
/** A meia hora que o Tab alcança. */
let current: Place = { column: 0, slot: 0 };

const cellId = ({ column, slot }: Place): string => `cell-${column}-${slot}`;
const cellOf = (at: Place): HTMLElement | null => document.getElementById(cellId(at));
const pieceOf = (order: number): HTMLElement => find(`piece-${order}`);

/** O desenho de um pedido, do tamanho que ele tem. */
export const pieceSvg = (tiling: Tiling, width: number, size: number): string =>
  `<svg viewBox="0 0 ${width} ${size}" class="glaze-${tiling.glaze}" aria-hidden="true">${tilesOf(tiling, width, size)}</svg>`;

/** Monta a agenda de um jogo, ainda sem ninguém. */
export function buildBoard(puzzle: Puzzle, tilings: readonly Tiling[]): void {
  const { staff, slots, busy, orders } = puzzle;
  current = { column: 0, slot: 0 };
  const head = `<div role="row" class="row head"><span role="columnheader" class="hour"><span class="sr">Horário</span></span>${staff
    .map(({ name }) => `<span role="columnheader">${escaped(name)}</span>`)
    .join("")}</div>`;
  const rows = Array.from({ length: slots }, (_row, slot) => {
    const cells = staff.map((_person, column) => {
      const isBusy = busy[column]?.includes(slot);
      const isFirst = isBusy && !busy[column]?.includes(slot - 1);
      return `<div role="gridcell" tabindex="-1" id="${cellId({ column, slot })}" class="cell${isBusy ? " busy" : ""}" data-column="${column}" data-slot="${slot}">${isFirst ? `<span aria-hidden="true">${busyName(puzzle, slot)}</span>` : ""}</div>`;
    });
    const isHalf = (puzzle.opens + slot * 30) % 60 !== 0;
    return `<div role="row" class="row"><span role="rowheader" class="hour${isHalf ? " half" : ""}">${clock(puzzle, slot)}</span>${cells.join("")}</div>`;
  });
  find("grid").innerHTML = head + rows.join("");
  find("pieces").innerHTML =
    orders
      .map(
        ({ name, size }, order) =>
          `<div class="piece${size === 1 ? " is-short" : ""}" id="piece-${order}" style="--size:${size}" hidden><span class="art"></span><b>${escaped(name)}</b></div>`,
      )
      .join("") + `<div class="shadow" id="shadow" hidden></div>`;
  const { style } = find<HTMLElement>("game");
  style.setProperty("--columns", String(staff.length));
  style.setProperty("--slots", String(slots));
  across = 0;
  measure(puzzle, tilings);
}

/**
 * Acerta o tamanho dos azulejos: quadrados, e com um número inteiro de pontos da tela, senão a
 * emenda entre dois da mesma cor aparece como um risco. O que sobra da largura vai para a coluna
 * das horas.
 */
export function measure(puzzle: Puzzle, tilings: readonly Tiling[]): void {
  const [game, board] = [find<HTMLElement>("game"), find<HTMLElement>("board")];
  const columns = puzzle.staff.length;
  game.style.removeProperty("--hour");
  const hours = parseFloat(getComputedStyle(game).getPropertyValue("--hour"));
  const cell = (board.clientWidth - hours) / columns;
  // No celular a agenda fica presa no alto, e os pedidos passam por baixo: metade da tela é dela.
  const isNarrow = window.matchMedia("(max-width: 639px)").matches;
  const room = isNarrow ? window.innerHeight * 0.5 : window.innerHeight - 400;
  const wanted = Math.min(isNarrow ? 38 : 56, Math.max(29, room / puzzle.slots));
  const fitting = Math.max(1, Math.round(cell / wanted));
  const dots = window.devicePixelRatio || 1;
  const tile = Math.floor((cell / fitting) * dots) / dots;
  game.style.setProperty("--tile", `${tile}px`);
  game.style.setProperty("--hour", `${board.clientWidth - tile * fitting * columns}px`);
  if (fitting === across) return;
  across = fitting;
  for (const [order, { size }] of puzzle.orders.entries()) {
    const tiling = tilings[order];
    const art = pieceOf(order).querySelector(".art");
    if (tiling && art) art.innerHTML = pieceSvg(tiling, across, size);
  }
}

function put(element: HTMLElement, { column, slot }: Place, size: number): void {
  element.style.setProperty("--column", String(column));
  element.style.setProperty("--slot", String(slot));
  element.style.setProperty("--size", String(size));
  element.style.setProperty("--from", String(column * across + slot));
}

/** O que se ouve de uma meia hora. */
function cellName(puzzle: Puzzle, places: Places, at: Place, cell: number | "busy" | null): string {
  const where = `${clock(puzzle, at.slot)}, ${puzzle.staff[at.column]?.name ?? ""}`;
  if (cell === "busy") return `${where}: ${busyName(puzzle, at.slot)}`;
  const order = cell === null ? undefined : puzzle.orders[cell];
  const start = cell === null ? null : places[cell];
  if (!order || !start) return `${where}: livre`;
  const [from, to] = [clock(puzzle, start.slot), clock(puzzle, start.slot + order.size)];
  return `${where}: ${the(order)}, das ${from} às ${to}`;
}

/** Põe na tela o que está na agenda. */
export function showBoard({ puzzle, places, held, upset, target }: BoardState): void {
  for (const [order, { size }] of puzzle.orders.entries()) {
    const piece = pieceOf(order);
    const at = places[order];
    piece.hidden = !at;
    piece.classList.toggle("is-held", held === order);
    piece.classList.toggle("is-upset", upset.includes(order));
    if (at) put(piece, at, size);
  }
  for (const [column, slots] of grid(puzzle, places).entries()) {
    for (const [slot, cell] of slots.entries()) {
      const element = cellOf({ column, slot });
      if (!element) continue;
      element.setAttribute("aria-label", capital(cellName(puzzle, places, { column, slot }, cell)));
      element.setAttribute("aria-selected", String(cell !== null && cell === held));
      element.tabIndex = column === current.column && slot === current.slot ? 0 : -1;
    }
  }
  showShadow(target && { ...target.at, size: puzzle.orders[target.order]?.size ?? 1 });
}

/** O contorno de onde a peça vai cair. */
export function showShadow(at: (Place & { size: number }) | null): void {
  const shadow = find<HTMLElement>("shadow");
  shadow.hidden = !at;
  if (at) put(shadow, at, at.size);
}

export const cellFrom = (target: EventTarget | null): Place | null => {
  const cell = target instanceof Element ? target.closest<HTMLElement>(".cell") : null;
  return cell && { column: Number(cell.dataset.column), slot: Number(cell.dataset.slot) };
};

/** Leva o teclado a uma meia hora, sem sair da agenda. */
export function focusCell({ staff, slots }: Puzzle, at: Place): void {
  const next = {
    column: Math.min(Math.max(at.column, 0), staff.length - 1),
    slot: Math.min(Math.max(at.slot, 0), slots - 1),
  };
  const [before, after] = [cellOf(current), cellOf(next)];
  if (before) before.tabIndex = -1;
  current = next;
  if (!after) return;
  after.tabIndex = 0;
  after.focus();
}

export const currentCell = (): Place => current;

/** Para onde cada tecla leva dentro da agenda. */
export function nextCell(
  { staff, slots }: Puzzle,
  { column, slot }: Place,
  event: KeyboardEvent,
): Place | null {
  const [right, bottom] = [staff.length - 1, slots - 1];
  switch (event.key) {
    case "ArrowUp":
      return { column, slot: slot - 1 };
    case "ArrowDown":
      return { column, slot: slot + 1 };
    case "ArrowLeft":
      return { column: column - 1, slot };
    case "ArrowRight":
      return { column: column + 1, slot };
    case "Home":
      return { column: 0, slot: event.ctrlKey ? 0 : slot };
    case "End":
      return { column: right, slot: event.ctrlKey ? bottom : slot };
    case "PageUp":
      return { column, slot: 0 };
    case "PageDown":
      return { column, slot: bottom };
    default:
      return null;
  }
}
