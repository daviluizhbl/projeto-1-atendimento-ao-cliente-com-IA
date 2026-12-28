import { count, exact, money, whole } from "../../comum/numero.ts";
import {
  escaped,
  find,
  line,
  link,
  listen,
  say,
  setSpots,
  svg,
  table,
  text,
} from "../../comum/pagina.ts";
import {
  FIELDS,
  problemOf,
  readForm,
  SIZES,
  START,
  START_CHOICES,
  type Asked,
  type Choices,
  type Field,
  type Fields,
} from "../src/form.ts";
import { leversFor, type Weighed } from "../src/levers.ts";
import {
  clientsFor,
  monthWith,
  perClient,
  priceFor,
  readingCost,
  rivalsFor,
  SIMPLES_LIMIT,
  usageOf,
  type Rival,
  type Split,
} from "../src/model.ts";
import { MODELS, READ_ON, RECEIVING, REFERENCES, type Answers } from "../src/research.ts";
import * as words from "../src/words.ts";

const field = (id: Field) => find<HTMLInputElement>(id);
const slide = find<HTMLInputElement>("slide");

// ─── O cartaz ───────────────────────────────────────────────────────────────

/** Até onde o controle vai: o bastante para caber o preço de hoje e os das etiquetas. */
const REACHES = [400, 800, 1_600, 3_200, 5_000];

function drawPoster(asked: Asked, left: number): void {
  const { price } = asked.plan;
  say("finding", words.headline(left));
  say("deck", words.deck(asked));

  const tags = words.tagsFor(asked);
  const farthest = Math.max(price, ...tags.map((each) => each.price));
  const reach = REACHES.find((limit) => farthest * 1.05 <= limit) ?? REACHES.at(-1) ?? 5_000;
  // Enquanto a pessoa arrasta, a régua não muda de tamanho debaixo do dedo.
  if (document.activeElement !== slide) slide.max = String(reach);
  slide.value = String(Math.round(price));
  slide.setAttribute("aria-valuetext", exact(Math.round(price)));
  const [least, most] = [Number(slide.min), Number(slide.max)];
  const at = Math.min(1, Math.max(0, (price - least) / (most - least)));
  // O meio do botão anda menos que a régua: ele para antes das pontas.
  find<HTMLElement>("stroke").style.setProperty("--at", `calc(22px + ${at} * (100% - 44px))`);

  find("tags").innerHTML = tags
    .map(
      (each) =>
        `<button type="button" class="tag" data-price="${each.price}" aria-pressed="${each.price === price}">` +
        `<b>${escaped(exact(each.price))}</b><span>${escaped(each.words)}</span></button>`,
    )
    .join("");
}

/** Preço comprido encolhe até caber na linha, sem mudar a altura dela. */
function fitPrice(): void {
  const [tag, grow] = [find<HTMLElement>("price-tag"), find<HTMLElement>("grow")];
  grow.style.setProperty("--shrink", "1");
  const box = tag.getBoundingClientRect();
  const over = (tag.lastElementChild?.getBoundingClientRect().right ?? box.right) - box.right;
  if (over <= 0) return;
  grow.style.setProperty("--shrink", String(Math.max(0.1, 1 - over / grow.offsetWidth)));
}

/** O leitor de tela ouve o resultado quando a pessoa para de mexer. */
let speaking: ReturnType<typeof setTimeout> | undefined;
function announce(sentence: string): void {
  clearTimeout(speaking);
  speaking = setTimeout(() => say("spoken", sentence), 700);
}

// ─── Para onde vai o dinheiro ───────────────────────────────────────────────

const ROWS = ["revenue", ...words.PARTS, "left"] as const;

function buildFall(): void {
  find("fall").innerHTML = ROWS.map(
    (part) =>
      `<div class="row" data-part="${part}"><dt class="what"><span class="name"></span><span class="more"></span></dt>` +
      `<dd class="value"></dd><dd class="track" aria-hidden="true"><i></i></dd></div>`,
  ).join("");
}

function drawFall(asked: Asked, choices: Choices, part: Split): void {
  const lowest = Math.min(0, part.left);
  const span = part.revenue - lowest;
  const percentOf = (value: number) => (value / span) * 100;
  const details = words.detailsOf(asked, choices);
  find<HTMLElement>("fall").style.setProperty("--zero", String(percentOf(-lowest)));
  let rest = part.revenue;
  for (const name of ROWS) {
    const row = find("fall").querySelector<HTMLElement>(`[data-part="${name}"]`);
    const bar = row?.querySelector<HTMLElement>("i");
    if (!row || !bar) continue;
    const write = (selector: string, words: string) => {
      const element = row.querySelector(selector);
      if (element) element.textContent = words;
    };
    let from = 0;
    if (name === "revenue") {
      write(".name", "O assinante paga");
      write(".value", exact(part.revenue));
    } else if (name === "left") {
      from = Math.min(0, part.left);
      write(".name", part.left < 0 ? "Prejuízo" : "Sobra");
      write(".value", exact(Math.abs(part.left)));
      bar.classList.toggle("hatched", part.left < 0);
    } else {
      rest -= part[name];
      from = rest;
      write(".name", words.PART_NAMES[name]);
      write(".more", details[name]);
      write(".value", part[name] < 0.005 ? "nada" : `− ${exact(part[name])}`);
    }
    bar.style.setProperty("--from", String(percentOf(from - lowest)));
    bar.style.setProperty("--size", String(percentOf(Math.abs(part[name]))));
    bar.hidden = Math.abs(part[name]) < 0.005;
  }
  say("fall-title", `Para onde vão os ${exact(asked.plan.price)}`);
}

// ─── O que muda a conta ─────────────────────────────────────────────────────

let levers: Weighed[] = [];

function drawLevers(fields: Fields, choices: Choices): void {
  levers = leversFor(fields, choices);
  const heaviest = Math.max(0.01, ...levers.map(({ delta }) => Math.abs(delta)));
  // Os botões são refeitos na ordem nova: quem estava em um continua nele.
  const focused = document.activeElement?.getAttribute("data-subject");
  say("levers-title", words.leversTitle(levers));
  find("levers").innerHTML = levers
    .map(({ subject, label, delta }) => {
      const size = (Math.abs(delta) / heaviest) * 50;
      const isWorse = delta < 0;
      return (
        `<li><button type="button" class="row lever" data-subject="${escaped(subject)}">` +
        `<span class="what name">${escaped(label)}</span>` +
        `<span class="value">${escaped(words.deltaOf(delta))}</span>` +
        `<span class="track" aria-hidden="true">${delta === 0 ? "" : `<i class="${isWorse ? "hatched" : ""}" style="--from: ${isWorse ? 50 - size : 50}; --size: ${size}"></i>`}</span></button></li>`
      );
    })
    .join("");
  if (focused) {
    find("levers")
      .querySelector<HTMLButtonElement>(`[data-subject="${focused}"]`)
      ?.focus({ preventScroll: true });
  }
}

// ─── Linhas que cruzam o zero ───────────────────────────────────────────────

interface Point {
  x: number;
  y: number;
}

interface Mark extends Point {
  words: string;
  isMine?: boolean;
  /** A que altura do ponto fica o nome, em pixels. Longe dele, um traço liga os dois. */
  rise?: number;
}

interface Curve {
  points: Point[];
  marks: Mark[];
  /** Uma linha deitada, com nome. */
  level?: { y: number; words: string };
  /** Completa os números do eixo de baixo. */
  unit: string;
  spots: { x: number; y: number; words: string }[];
  label: string;
  height: number;
}

/** Números redondos entre os dois, com espaço para no máximo `most`. */
function ticks(from: number, to: number, most: number): number[] {
  const rough = (to - from) / most;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((each) => each * power).find((each) => each >= rough) ?? 1;
  const first = Math.ceil(from / step);
  return Array.from({ length: Math.floor(to / step) - first + 1 }, (_, i) => (first + i) * step);
}

interface Box {
  x: number;
  y: number;
  width: number;
}

/** Quem anota onde já há nome escrito, para um não cair em cima do outro. */
function shelf(): (box: Box) => boolean {
  const taken: Box[] = [];
  return (box) => {
    const isFree = taken.every(
      (other) =>
        Math.abs(other.y - box.y) > 17 ||
        box.x > other.x + other.width + 6 ||
        other.x > box.x + box.width + 6,
    );
    if (isFree) taken.push(box);
    return isFree;
  };
}

/** Largura aproximada de um nome em negrito, em pixels. */
const widthOf = (words: string): number => words.length * 8.2;

function drawCurve(id: string, curve: Curve): void {
  const { points, marks, level, unit, label, height } = curve;
  const width = find(id).clientWidth;
  if (width === 0) return;
  const [left, bottom, top] = [2, 48, 30];
  const xs = points.map(({ x }) => x);
  const ys = [0, ...points.map(({ y }) => y), ...(level ? [level.y] : [])];
  const [lastX, low, high] = [Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = (high - low || 1) * 0.08;
  const [floor, ceiling] = [low < 0 ? low - room : 0, high + room];
  const at = (x: number) => left + (x / lastX) * (width - left - 10);
  const up = (y: number) => top + ((ceiling - y) / (ceiling - floor)) * (height - bottom - top);

  const path = points
    .map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${at(x).toFixed(1)} ${up(y).toFixed(1)}`)
    .join("");
  const ends = `L${at(lastX)} ${up(0)}L${at(xs[0] ?? 0)} ${up(0)}z`;
  const isUnderLevel = (y: number) => level && Math.abs(up(y) - up(level.y)) < 18;
  const grid = ticks(floor, ceiling, 5).map(
    (y) =>
      line(left, up(y), width, up(y), y === 0 ? 'style="stroke: var(--ink)"' : "") +
      (isUnderLevel(y) ? "" : text(left, up(y) - 6, money(y))),
  );
  const below = ticks(0, lastX, width < 480 ? 4 : 7).map((x) => {
    const anchor = x === 0 ? "start" : at(x) > width - 24 ? "end" : "middle";
    const px = anchor === "end" ? width : at(x);
    return text(px, height - bottom + 20, whole(x), `text-anchor="${anchor}"`);
  });
  const take = shelf();
  // O nome da linha deitada fica do lado em que a curva passa longe dela.
  const crossing = level ? (points.find(({ y }) => y >= level.y)?.x ?? lastX) : 0;
  const isEarly = crossing < lastX / 2;
  if (level) {
    const long = widthOf(level.words);
    take({ x: isEarly ? width - long : left, y: up(level.y) - 8, width: long });
  }
  // O ponto de quem usa a página escolhe o lugar primeiro. Sem lugar, o nome não sai: o valor
  // continua no toque, na tabela e na frase.
  const inOrder = [...marks].sort((a, b) => Number(b.isMine ?? false) - Number(a.isMine ?? false));
  const dots = inOrder.map(({ x, y, words: said, isMine, rise = y < 0 ? -24 : 12 }) => {
    const [px, py] = [at(x), up(y)];
    const isRight = px > width * 0.6;
    const isFar = Math.abs(rise) > 30;
    const [near, long] = [px + (isFar ? 6 : 12) * (isRight ? -1 : 1), widthOf(said)];
    const hasRoom = take({ x: isRight ? near - long : near, y: py - rise, width: long });
    return (
      (isFar && hasRoom
        ? `<line x1="${px}" y1="${py}" x2="${px}" y2="${py - rise}" stroke="var(--soft)"/>`
        : "") +
      `<circle cx="${px}" cy="${py}" r="${isMine ? 8 : 6}" fill="var(--${isMine ? "price" : "ink"})" stroke="var(--bg)" stroke-width="2"/>` +
      (hasRoom
        ? text(near, py - rise, said, `class="strong" ${isRight ? 'text-anchor="end"' : ""}`)
        : "")
    );
  });
  svg(
    id,
    { width, height },
    label,
    `<defs><pattern id="${id}-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.5" height="7" fill="var(--soft)"/></pattern>` +
      `<clipPath id="${id}-below"><rect x="0" y="${up(0)}" width="${width}" height="${height}"/></clipPath></defs>` +
      `<path d="${path}${ends}" fill="url(#${id}-hatch)" opacity=".5" clip-path="url(#${id}-below)"/>` +
      grid.join("") +
      below.join("") +
      text(left, height - 6, unit) +
      (level
        ? `<line x1="${left}" y1="${up(level.y)}" x2="${width}" y2="${up(level.y)}" stroke="var(--price)" stroke-width="2"/>` +
          text(
            isEarly ? width : left,
            up(level.y) - 8,
            level.words,
            `class="strong" ${isEarly ? 'text-anchor="end"' : ""}`,
          )
        : "") +
      `<path d="${path}" fill="none" stroke="var(--left)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>` +
      dots.reverse().join(""),
  );
  setSpots(
    id,
    curve.spots.map(({ x, y, words: said }) => ({ x: at(x), y: up(y), words: said })),
  );
}

const outcome = (left: number): string =>
  left < 0 ? `prejuízo de ${money(-left)}` : words.remains(left);

/** De `from` a `to`, em passos iguais e números inteiros. */
const steps = (from: number, to: number, amount: number): number[] => [
  ...new Set(
    Array.from({ length: amount + 1 }, (_, index) =>
      Math.round(from + ((to - from) * index) / amount),
    ),
  ),
];

// ─── O tamanho do assinante ─────────────────────────────────────────────────

const SHOPS = SIZES.map(({ name, team, bookings }) => ({
  ...{ name, team: Number(team) },
  bookings: Number(bookings.replaceAll(".", "")),
}));

function drawSizes(asked: Asked): void {
  const { plan, clients, goal } = asked;
  const leftAt = (bookings: number) => perClient({ ...plan, bookings }, clients).left;
  const farthest = Math.max(1_500, Math.ceil((plan.bookings * 1.25) / 500) * 500);
  const said = (bookings: number) =>
    `${count(bookings, "horário", "horários")}: ${outcome(leftAt(bookings))}`;
  const isMine = (shop: { bookings: number }) => shop.bookings === plan.bookings;
  drawCurve("sizes-chart", {
    points: steps(0, farthest, 120).map((x) => ({ x, y: leftAt(x) })),
    marks: [
      ...SHOPS.map((shop) => ({
        ...{ x: shop.bookings, y: leftAt(shop.bookings), isMine: isMine(shop) },
        words: shop.name,
      })),
      ...(SHOPS.some(isMine)
        ? []
        : [
            {
              ...{ x: plan.bookings, y: leftAt(plan.bookings), isMine: true },
              words: "o seu",
            },
          ]),
    ],
    unit: "horários marcados por mês",
    spots: steps(0, farthest, 30).map((x) => ({ x, y: leftAt(x), words: said(x) })),
    label: `O que sobra de um assinante conforme os horários por mês. ${SHOPS.map((shop) => `${shop.name}: ${said(shop.bookings)}`).join(". ")}.`,
    height: 330,
  });

  say("sizes-title", words.sizesTitle(asked));
  say("sizes-text", words.sizesText(asked));
  const priced = (value: number | null) => (value === null ? "não chega" : exact(value));
  const hasGoal = goal > 0;
  table(
    "sizes-table",
    [
      "Assinante",
      `A ${exact(plan.price)}`,
      "Preço que paga as contas",
      ...(hasGoal ? [`Preço que deixa ${exact(goal)} por mês`] : []),
    ],
    SHOPS.map(({ name, bookings }) => {
      const shop = { ...plan, bookings };
      return [
        `${escaped(name)}<span class="more">${count(bookings, "horário", "horários")}</span>`,
        escaped(outcome(leftAt(bookings))),
        `<b class="big">${priced(priceFor(shop, clients, 0))}</b>`,
        ...(hasGoal
          ? [`<b class="big">${priced(priceFor(shop, clients, goal / clients))}</b>`]
          : []),
      ];
    }),
  );
}

// ─── Quantos assinantes ─────────────────────────────────────────────────────

function drawClients(asked: Asked): void {
  const { plan, clients, goal } = asked;
  const [even, needed] = [clientsFor(plan, 0), goal > 0 ? clientsFor(plan, goal) : null];
  const limit = Math.max(1, Math.floor(SIMPLES_LIMIT / 12 / plan.price));
  const interesting = Math.max(clients, even ?? 0, needed ?? 0);
  const last = Math.min(limit, Math.max(10, Math.ceil(interesting * 1.2)));
  const leftAt = (amount: number) => monthWith(plan, amount).left;
  const said = (amount: number) =>
    `${count(amount, "assinante", "assinantes")}: ${outcome(leftAt(amount))} no mês`;
  const marks: Mark[] = [];
  if (even !== null && even > 1 && even !== clients) {
    // No celular o nome cairia em cima da linha, e o título já diz o número.
    const words = find("clients-chart").clientWidth < 640 ? "" : `${whole(even)} pagam as contas`;
    marks.push({ x: even, y: leftAt(even), words, ...(words ? { rise: 52 } : {}) });
  }
  if (needed !== null && needed !== clients) {
    marks.push({ x: needed, y: leftAt(needed), words: whole(needed) });
  }
  marks.push({ x: clients, y: leftAt(clients), words: `você: ${whole(clients)}`, isMine: true });
  drawCurve("clients-chart", {
    points: steps(1, last, 120).map((x) => ({ x, y: leftAt(x) })),
    marks: marks.filter(({ x }) => x <= last),
    ...(needed === null ? {} : { level: { y: goal, words: `${exact(goal)} por mês` } }),
    unit: "assinantes",
    spots: steps(1, last, 40).map((x) => ({ x, y: leftAt(x), words: said(x) })),
    label: `O que sobra no mês conforme o número de assinantes. ${words.clientsTitle(asked)}.`,
    height: 340,
  });
  say("clients-title", words.clientsTitle(asked));
  say("clients-text", words.clientsText(asked));
  const shown = [1, 5, 10, 20, 35, 50, 100, 200, 500, 1_000].filter((amount) => amount <= last);
  const rows = [
    ...new Set([...shown, clients, ...(even ? [even] : []), ...(needed ? [needed] : [])]),
  ];
  table(
    "clients-table",
    ["Assinantes", "Entra no mês", "Sai no mês", "Sobra"],
    rows
      .filter((amount) => amount <= limit)
      .sort((a, b) => a - b)
      .map((amount) => {
        const { revenue, left } = monthWith(plan, amount);
        return [whole(amount), money(revenue), money(revenue - left), money(left)];
      }),
  );
}

// ─── A IA ───────────────────────────────────────────────────────────────────

function buildModels(): void {
  find("models").innerHTML = MODELS.map(
    ({ id, name }) =>
      `<li><label class="row" for="model-${id}"><span class="what name"><input type="radio" name="model" id="model-${id}" value="${id}"/>${escaped(name)}</span>` +
      `<span class="value"></span><span class="track" aria-hidden="true"><i></i></span></label></li>`,
  ).join("");
}

function drawModels({ plan }: Asked, cost: number): void {
  const { readings } = usageOf(plan);
  const costs = MODELS.map((model) => readings * readingCost({ ...plan, model }));
  const most = Math.max(0.01, ...costs);
  for (const [index, row] of [...find("models").querySelectorAll(".row")].entries()) {
    const value = costs[index] ?? 0;
    const [label, bar] = [row.querySelector(".value"), row.querySelector<HTMLElement>("i")];
    if (label) label.textContent = value > 0 && value < 0.01 ? "< R$ 0,01" : exact(value);
    bar?.style.setProperty("--size", String((value / most) * 100));
  }
  say("ai-title", words.aiTitle(cost));
}

// ─── Quem já vende ──────────────────────────────────────────────────────────

const GROUPS: [Answers, string][] = [
  ["ai", "Com IA que conversa"],
  ["menu", "Com robô de menu"],
  ["none", "Sem robô, só avisos"],
];

function drawMarket({ plan, team }: Asked): void {
  const rivals = rivalsFor(team);
  const farthest = Math.max(plan.price, ...rivals.map(({ total }) => total)) * 1.02;
  const row = ({ who, total }: Rival) =>
    `<li class="row"><span class="what">${escaped(who)}</span><span class="value">${escaped(exact(total))}</span>` +
    `<span class="track" aria-hidden="true"><i style="--size: ${(total / farthest) * 100}"></i></span></li>`;
  const market = find<HTMLElement>("market");
  market.style.setProperty("--mine", String((plan.price / farthest) * 100));
  market.innerHTML =
    `<p class="key">O seu preço: ${escaped(exact(plan.price))}</p>` +
    GROUPS.map(([answers, title]) => {
      const group = rivals.filter((rival) => rival.answers === answers);
      if (group.length === 0) return "";
      return `<h3>${title}</h3><ul class="rows">${group.map(row).join("")}</ul>`;
    }).join("");
  say("market-title", words.marketTitle(team, rivals));
  say("market-text", words.marketText(plan.price, rivals));
  table(
    "market-table",
    ["Empresa", "Por mês", "Quem responde ao cliente", "O que saber"],
    rivals.map(({ who, url, total, answers, note }) => [
      link({ name: who, url }),
      exact(total),
      escaped(GROUPS.find(([kind]) => kind === answers)?.[1] ?? ""),
      escaped(note),
    ]),
  );
}

function buildSources(): void {
  say(
    "read-on",
    `Os preços foram lidos em ${READ_ON}. Cada um pode mudar a qualquer dia, e os campos do começo da página aceitam o valor novo.`,
  );
  find("sources").innerHTML = REFERENCES.map(
    ({ what, value, note, sources }) =>
      `<li><h3>${escaped(what)}</h3><p class="value">${escaped(value)}</p><p>${escaped(note)}</p>` +
      `<p class="quiet">${sources.map(link).join(", ")}</p></li>`,
  ).join("");
}

// ─── O formulário ───────────────────────────────────────────────────────────

const chosen = (name: string): string =>
  document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

const choicesNow = (): Choices => ({
  model: chosen("model"),
  receiving: chosen("receiving"),
  payer: chosen("payer") === "client" ? "client" : "me",
});

const fieldsNow = (): Fields =>
  Object.fromEntries(FIELDS.map((id) => [id, field(id).value])) as Fields;

function write(fields: Partial<Fields>, choices: Partial<Choices>): void {
  for (const id of FIELDS) {
    const value = fields[id];
    if (value !== undefined) field(id).value = value;
  }
  for (const [name, value] of Object.entries(choices)) {
    const radio = document.querySelector<HTMLInputElement>(`#${name}-${CSS.escape(value)}`);
    if (radio) radio.checked = true;
  }
}

let current: { asked: Asked; choices: Choices } | null = null;

function draw(): void {
  if (!current) return;
  fitPrice();
  const { asked, choices } = current;
  const part = perClient(asked.plan, asked.clients);
  drawPoster(asked, part.left);
  drawFall(asked, choices, part);
  drawLevers(fieldsNow(), choices);
  drawSizes(asked);
  drawClients(asked);
  drawModels(asked, part.ai);
  drawMarket(asked);
}

const MEMORY = "preco-certo";

function update(): void {
  const [fields, choices] = [fieldsNow(), choicesNow()];
  const problem = problemOf(fields);
  const isPrice = problem?.field === "price";
  say("price-problem", isPrice ? problem.message : "");
  say("problem", problem && !isPrice ? problem.message : "");
  for (const id of FIELDS) {
    if (problem?.field === id) field(id).setAttribute("aria-invalid", "true");
    else field(id).removeAttribute("aria-invalid");
  }
  find("grow").setAttribute("data-value", fields.price.trim() || " ");
  // Os centavos do cartaz são enfeite: quem digita os seus vê os seus.
  find("cents").classList.toggle("sr", /[^\d]/.test(fields.price.trim()));
  fitPrice();
  for (const button of find("sizes").querySelectorAll("button")) {
    const size = SIZES.find(({ name }) => name === button.textContent);
    const isOn = size?.team === fields.team.trim() && size.bookings === fields.bookings.trim();
    button.setAttribute("aria-pressed", String(isOn));
  }
  // O engano pode estar em um campo guardado em "Mudar o resto da conta".
  const hidden = problem && field(problem.field).closest("details");
  if (hidden) hidden.open = true;
  if (problem) return;

  current = { asked: readForm(fields, choices), choices };
  draw();
  announce(words.headline(perClient(current.asked.plan, current.asked.clients).left));
  try {
    localStorage.setItem(MEMORY, JSON.stringify({ fields, choices }));
  } catch {
    // Sem onde guardar, a página só não lembra na próxima visita.
  }
}

const textIn = (from: unknown, key: string): string => {
  const value: unknown =
    typeof from === "object" && from !== null ? new Map(Object.entries(from)).get(key) : null;
  return typeof value === "string" ? value.slice(0, 20) : "";
};

function remember(): void {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(MEMORY) ?? "null");
    if (typeof saved !== "object" || saved === null) return;
    const { fields: old, choices } = saved as Record<string, unknown>;
    const fields = Object.fromEntries(FIELDS.map((id) => [id, textIn(old, id)])) as Fields;
    if (problemOf(fields)) return;
    const payer = textIn(choices, "payer") === "client" ? "client" : "me";
    const [model, receiving] = [textIn(choices, "model"), textIn(choices, "receiving")];
    write(fields, { payer, model, receiving });
  } catch {
    // O que estava guardado não serve mais: fica o exemplo do começo.
  }
}

find("sizes").innerHTML = SIZES.map(
  ({ name }) => `<button type="button">${escaped(name)}</button>`,
).join("");
find("receiving").innerHTML = RECEIVING.map(
  ({ id, name }) =>
    `<label class="choice"><input type="radio" name="receiving" id="receiving-${id}" value="${id}"/>${escaped(name)}</label>`,
).join("");
buildFall();
buildModels();
buildSources();
write(START, START_CHOICES);
remember();
update();

for (const id of ["form", "price", "models"]) find(id).addEventListener("input", update);
find("form").addEventListener("submit", (event) => event.preventDefault());
slide.addEventListener("input", () => {
  // Com "89,90" no preço, a régua já está em 90: não há o que trocar.
  if (Math.round(current?.asked.plan.price ?? 0) === Number(slide.value)) return;
  write({ price: whole(Number(slide.value)) }, {});
  update();
});
slide.addEventListener("change", update);

/** O botão tocado dentro de uma lista, mesmo que o toque caia no texto dele. */
const buttonIn = (event: Event): HTMLButtonElement | null =>
  event.target instanceof Element ? event.target.closest("button") : null;

find("tags").addEventListener("click", (event) => {
  const price = buttonIn(event)?.getAttribute("data-price");
  if (!price) return;
  write({ price: whole(Number(price)) }, {});
  update();
  find("tags").querySelector<HTMLButtonElement>(`[data-price="${price}"]`)?.focus();
});
find("sizes").addEventListener("click", (event) => {
  const size = SIZES.find(({ name }) => name === buttonIn(event)?.textContent);
  if (!size) return;
  write({ team: size.team, bookings: size.bookings }, {});
  update();
});
find("levers").addEventListener("click", (event) => {
  const subject = buttonIn(event)?.getAttribute("data-subject");
  const lever = levers.find((each) => each.subject === subject);
  if (!lever) return;
  write(lever.fields ?? {}, lever.choices ?? {});
  update();
});
find("reset").addEventListener("click", () => {
  write(START, START_CHOICES);
  update();
});
find("copy").addEventListener("click", () => {
  if (!current) return;
  navigator.clipboard.writeText(words.summary(current.asked, current.choices)).then(
    () => say("copied", "Copiado."),
    () => say("copied", "O navegador não deixou copiar."),
  );
});
for (const id of ["sizes-chart", "clients-chart"]) listen(id, "x");

const watcher = new ResizeObserver(() => draw());
watcher.observe(find("clients-chart"));
// A letra do cartaz chega depois e tem outra largura.
void document.fonts.ready.then(fitPrice);
