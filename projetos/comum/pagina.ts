// O que as calculadoras têm em comum na página: achar um elemento, escrever nele, desenhar em SVG
// e mostrar o valor de cada ponto ao toque, ao mouse e às setas do teclado.

export function find<T extends Element>(id: string): T {
  const element = document.querySelector<T>(`#${id}`);
  if (!element) throw new Error(`Falta #${id} na página.`);
  return element;
}

export const say = (id: string, text: string): void => {
  find(id).textContent = text;
};

export const escaped = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

export const link = ({ name, url }: { name: string; url: string }): string =>
  `<a href="${escaped(url)}">${escaped(name)}</a>`;

/** As células já chegam como HTML. */
export const table = (id: string, head: string[], rows: string[][]): void => {
  find(id).innerHTML =
    `<thead><tr>${head.map((cell) => `<th scope="col">${escaped(cell)}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>`;
};

// ─── Desenho ────────────────────────────────────────────────────────────────

export const svg = (
  id: string,
  { width, height }: { width: number; height: number },
  label: string,
  body: string,
): void => {
  const element = find<SVGSVGElement>(id);
  element.setAttribute("viewBox", `0 0 ${width} ${height}`);
  element.style.height = `${height}px`;
  element.setAttribute("aria-label", label);
  element.innerHTML = body;
};

export const line = (x1: number, y1: number, x2: number, y2: number, more = ""): string =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--line)" ${more}/>`;

export const text = (x: number, y: number, words: string, more = ""): string =>
  `<text x="${x}" y="${y}" ${more}>${escaped(words)}</text>`;

export interface Spot {
  x: number;
  y: number;
  words: string;
}

/** Os pontos de cada gráfico que respondem ao toque. */
const spots = new Map<string, Spot[]>();

/** Troca os pontos de um gráfico, e esconde o que estava à mostra. */
export function setSpots(id: string, points: Spot[]): void {
  spots.set(id, points);
  showSpot(id, null);
}

function showSpot(id: string, index: number | null): void {
  const figure = find(id).parentElement;
  const tip = figure?.querySelector<HTMLElement>(".tip");
  const spot = index === null ? undefined : spots.get(id)?.[index];
  if (!figure || !tip) return;
  tip.style.opacity = spot ? "1" : "0";
  // Escondida, volta para o canto: parada onde estava, alargaria a página ao virar o celular.
  if (!spot) tip.style.transform = "none";
  if (!spot) return;
  tip.textContent = spot.words;
  const x = Math.min(
    Math.max(spot.x - tip.offsetWidth / 2, 0),
    figure.clientWidth - tip.offsetWidth,
  );
  tip.style.transform = `translate(${x}px, ${Math.max(spot.y - tip.offsetHeight - 10, -20)}px)`;
}

export function listen(id: string, by: "x" | "y"): void {
  const element = find<SVGSVGElement>(id);
  let current: number | null = null;
  const show = (index: number | null) => showSpot(id, (current = index));
  element.addEventListener("pointermove", (event) => {
    const box = element.getBoundingClientRect();
    const at = by === "x" ? event.clientX - box.left : event.clientY - box.top;
    const all = spots.get(id) ?? [];
    let best: number | null = null;
    for (const [index, spot] of all.entries()) {
      const before = best === null ? undefined : all[best];
      if (!before || Math.abs(spot[by] - at) < Math.abs(before[by] - at)) best = index;
    }
    show(best);
  });
  element.addEventListener("pointerleave", () => show(null));
  element.addEventListener("blur", () => show(null));
  element.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const last = (spots.get(id)?.length ?? 0) - 1;
    if (event.key === "Escape") show(null);
    if (!step || last < 0) return;
    event.preventDefault();
    show(Math.min(Math.max((current ?? (step > 0 ? -1 : last + 1)) + step, 0), last));
  });
}
