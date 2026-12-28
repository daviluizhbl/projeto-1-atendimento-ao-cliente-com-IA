import {
  chanceToNotice,
  emptyOf,
  lossOf,
  lossRange,
  marginOf,
  missedChances,
  missedRange,
  MONTH,
  periodsToNotice,
  recovered,
  worthwhileFrom,
  YEAR,
  type Business,
} from "../src/model.ts";
import { problemOf, readForm, type Fields } from "../src/form.ts";
import { CUTS, RATES, REMINDER_CUT, REMINDER_CUT_MIDDLE, REMINDER_PRICE } from "../src/research.ts";

// ─── Texto e números ────────────────────────────────────────────────────────

const whole = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const short = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const cents = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const reais = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const money = (value: number): string =>
  Math.abs(value) < 10 && Math.round(value * 100) % 100 !== 0
    ? cents.format(value)
    : reais.format(value);
/** O valor de um atendimento, com os centavos quando há. */
const exact = (value: number): string =>
  Math.round(value * 100) % 100 === 0 ? reais.format(value) : cents.format(value);
const moneyBetween = (low: number, high: number): string =>
  money(low) === money(high) ? money(high) : `${money(low)} a ${money(high)}`;
const percent = (share: number): string => `${short.format(share * 100)}%`;
const count = (n: number, one: string, many: string): string =>
  `${whole.format(n)} ${n === 1 ? one : many}`;

const escaped = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function find<T extends Element>(id: string): T {
  const element = document.querySelector<T>(`#${id}`);
  if (!element) throw new Error(`Falta #${id} na página.`);
  return element;
}

const say = (id: string, text: string): void => {
  find(id).textContent = text;
};

// ─── Desenho ────────────────────────────────────────────────────────────────

const svg = (id: string, width: number, height: number, label: string, body: string): void => {
  const element = find<SVGSVGElement>(id);
  element.setAttribute("viewBox", `0 0 ${width} ${height}`);
  element.style.height = `${height}px`;
  element.setAttribute("aria-label", label);
  element.innerHTML = body;
};

const line = (x1: number, y1: number, x2: number, y2: number, more = ""): string =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--line)" ${more}/>`;

const text = (x: number, y: number, words: string, more = ""): string =>
  `<text x="${x}" y="${y}" ${more}>${escaped(words)}</text>`;

const table = (id: string, head: string[], rows: string[][]): void => {
  find(id).innerHTML =
    `<thead><tr>${head.map((cell) => `<th scope="col">${escaped(cell)}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>`;
};

const link = ({ name, url }: { name: string; url: string }): string =>
  `<a href="${escaped(url)}">${escaped(name)}</a>`;

interface Spot {
  x: number;
  y: number;
  words: string;
}

/** O que o toque, o mouse e as setas do teclado mostram em cada gráfico. */
const spots = new Map<string, Spot[]>();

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

function listen(id: string, by: "x" | "y"): void {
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

// ─── A agenda das quatro semanas ────────────────────────────────────────────

const MOST_SQUARES = 1_000;

/** Uma ordem sorteada, sempre a mesma: mudar o número de faltas não embaralha as outras. */
function shuffled(size: number): number[] {
  const order = Array.from({ length: size }, (_, index) => index);
  let state = 20_261;
  for (let index = size - 1; index > 0; index -= 1) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    const other = state % (index + 1);
    [order[index], order[other]] = [order[other] ?? 0, order[index] ?? 0];
  }
  return order;
}

/** O maior quadrado que faz caber `amount` deles em uma área. */
function squareFor(amount: number, width: number, height: number): number {
  for (let size = 30; size > 3; size -= 0.5) {
    if (Math.floor(width / size) * Math.floor(height / size) >= amount) return size;
  }
  return 3;
}

function drawAgenda(business: Business): void {
  const width = find("agenda").clientWidth;
  const { booked, missed, filled } = business;
  const unit = Math.max(1, Math.ceil(booked / MOST_SQUARES));
  const squares = Math.round(booked / unit);
  const [lostSquares, filledSquares] = [
    Math.round(emptyOf(business) / unit),
    Math.round(filled / unit),
  ];
  const order = shuffled(squares);
  const lost = new Set(order.slice(0, lostSquares));
  const kept = new Set(order.slice(lostSquares, lostSquares + filledSquares));

  const columns = width < 480 ? 2 : 4;
  const [gap, top] = [width < 480 ? 20 : 26, 26];
  const weekWidth = (width - gap * (columns - 1)) / columns;
  const perWeek = Math.ceil(squares / 4);
  const size = squareFor(perWeek, weekWidth, width < 480 ? 150 : 330);
  const across = Math.floor(weekWidth / size);
  const weekHeight = Math.ceil(perWeek / across) * size;

  const marks: string[] = [];
  let index = 0;
  for (let week = 0; week < 4; week += 1) {
    const x = (week % columns) * (weekWidth + gap);
    const y = Math.floor(week / columns) * (weekHeight + top + 18);
    marks.push(text(x, y + 14, `Semana ${week + 1}`));
    const amount = Math.floor(squares / 4) + (week < squares % 4 ? 1 : 0);
    for (let slot = 0; slot < amount; slot += 1, index += 1) {
      const color = lost.has(index) ? "lost" : kept.has(index) ? "kept" : "rest";
      const [left, down] = [x + (slot % across) * size, y + top + Math.floor(slot / across) * size];
      const side = size - Math.max(2, size * 0.14);
      marks.push(
        `<rect x="${left.toFixed(1)}" y="${down.toFixed(1)}" width="${side.toFixed(1)}" height="${side.toFixed(1)}" rx="2" fill="var(--${color})"/>`,
      );
    }
  }
  const rows = Math.ceil(4 / columns);
  const came = booked - missed;
  const label = `${count(booked, "horário marcado", "horários marcados")} em quatro semanas: ${count(came, "cliente veio", "clientes vieram")}, ${count(emptyOf(business), "cadeira ficou vazia", "cadeiras ficaram vazias")} e ${count(filled, "falta foi preenchida", "faltas foram preenchidas")}.`;
  svg("agenda", width, rows * (weekHeight + top) + (rows - 1) * 18, label, marks.join(""));

  find("agenda-key").innerHTML = [
    ["rest", `${count(came, "veio", "vieram")}`],
    ["lost", count(emptyOf(business), "cadeira vazia", "cadeiras vazias")],
    ...(filled > 0 ? [["kept", count(filled, "falta preenchida", "faltas preenchidas")]] : []),
  ]
    .map(([color, words]) => `<li><i style="background: var(--${color})"></i>${words}</li>`)
    .join("");
  say(
    "agenda-note",
    `Cada quadrado ${unit === 1 ? "é um horário marcado" : `vale ${unit} horários marcados`}. O lugar das faltas é sorteado: só a quantidade é a sua.`,
  );
}

// ─── O acaso ────────────────────────────────────────────────────────────────

function drawChance(business: Business): void {
  const width = find("chance").clientWidth;
  const chances = missedChances(business);
  const { low, high } = missedRange(business);
  // Mostra só onde há chance de verdade; o resto da linha seria vazio.
  const most = Math.max(...chances);
  const shown = chances.map((chance, missed) => ({ chance, missed }));
  const from = shown.findIndex(({ chance }) => chance > most * 0.004);
  const to = shown.findLastIndex(({ chance }) => chance > most * 0.004);
  const bars = shown.slice(from, to + 1);

  const [height, bottom] = [230, 34];
  const slot = width / bars.length;
  const thick = Math.max(1, Math.min(24, slot - 2));
  const every = [1, 2, 5, 10, 20, 50, 100, 200].find((step) => (width / bars.length) * step > 34);
  const marks = bars.map(({ chance, missed }, index) => {
    const x = index * slot + (slot - thick) / 2;
    const tall = Math.max(1, (chance / most) * (height - bottom - 30));
    const y = height - bottom - tall;
    const usual = missed >= low && missed <= high;
    const round = Math.min(4, thick / 2, tall);
    const shape = `M${x} ${height - bottom}V${y + round}q0 ${-round} ${round} ${-round}h${thick - 2 * round}q${round} 0 ${round} ${round}V${height - bottom}z`;
    return (
      `<path d="${shape}" fill="var(--${usual ? "lost" : "rest"})"/>` +
      (missed % (every ?? 500) === 0
        ? text(x + thick / 2, height - bottom + 20, whole.format(missed), 'text-anchor="middle"')
        : "")
    );
  });
  spots.set(
    "chance",
    bars.map(({ chance, missed }, index) => ({
      x: (index + 0.5) * slot,
      y: height - bottom - (chance / most) * (height - bottom - 30),
      words: `${count(missed, "falta", "faltas")}: ${percent(chance)} de chance`,
    })),
  );
  const now = (business.missed - from + 0.5) * slot;
  const mine =
    business.missed >= from && business.missed <= to
      ? `<line x1="${now}" y1="14" x2="${now}" y2="${height - bottom}" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="6 4"/>` +
        text(
          now + (now > width - 150 ? -8 : 8),
          22,
          `sua contagem: ${whole.format(business.missed)}`,
          `class="strong" ${now > width - 150 ? 'text-anchor="end"' : ""}`,
        )
      : "";
  svg(
    "chance",
    width,
    height,
    `Chance de cada número de faltas nas próximas quatro semanas. Em 8 de cada 10 períodos, de ${whole.format(low)} a ${whole.format(high)}.`,
    marks.join("") + line(0, height - bottom, width, height - bottom) + mine,
  );
  table(
    "chance-table",
    ["Faltas em quatro semanas", "Chance"],
    bars.map(({ chance, missed }) => [whole.format(missed), percent(chance)]),
  );

  const loss = lossRange(business);
  say(
    "chance-title",
    low === high
      ? `Sem nada mudar, espere ${count(low, "falta", "faltas")} nas próximas quatro semanas`
      : `Sem nada mudar, as próximas quatro semanas podem ter ${low === 0 ? "até" : `de ${whole.format(low)} a`} ${count(high, "falta", "faltas")}`,
  );
  say(
    "chance-say",
    `É só o acaso, com os mesmos clientes e o mesmo atendimento. Em dinheiro, ${loss.high === 0 ? "nenhuma levaria nada" : `o mês vai de ${moneyBetween(loss.low * MONTH, loss.high * MONTH)}`}. Por isso, um mês melhor ou pior, sozinho, não diz que algo mudou.`,
  );
}

// ─── Os estudos ─────────────────────────────────────────────────────────────

interface Row {
  name: string;
  low: number;
  value: number | null;
  high: number;
  words: string;
  mine?: boolean;
}

/** Uma linha por medida, com o ponto no valor e o traço na faixa. */
function drawRows(id: string, rows: Row[], ticks: number[], label: string): void {
  const width = find(id).clientWidth;
  const [tall, top] = [54, 6];
  const highest = ticks.at(-1) ?? 1;
  const at = (value: number) => 8 + (value / highest) * (width - 24);
  const height = top + rows.length * tall + 26;
  const grid = ticks.map(
    (tick) =>
      line(at(tick), top, at(tick), height - 26) +
      text(at(tick), height - 6, `${tick}%`, 'text-anchor="middle"'),
  );
  const marks = rows.map(({ name, low, value, high, mine }, index) => {
    const y = top + index * tall;
    const color = `var(--${mine ? "lost" : "kept"})`;
    return (
      text(
        0,
        y + 18,
        name,
        'class="strong" paint-order="stroke" stroke="var(--bg)" stroke-width="5"',
      ) +
      (high > low
        ? `<line x1="${at(low)}" y1="${y + 36}" x2="${at(high)}" y2="${y + 36}" stroke="${color}" stroke-width="${value === null ? 8 : 2}" stroke-linecap="round"/>`
        : "") +
      (value === null
        ? ""
        : `<circle cx="${at(value)}" cy="${y + 36}" r="${mine ? 7 : 6}" fill="${color}" stroke="var(--bg)" stroke-width="2"/>`)
    );
  });
  svg(id, width, height, label, grid.join("") + marks.join(""));
  spots.set(
    id,
    rows.map(({ low, value, high, words }, index) => ({
      x: at(value ?? (low + high) / 2),
      y: top + index * tall + 30,
      words,
    })),
  );
}

function drawResearch(business: Business): void {
  drawRows(
    "cuts",
    CUTS.map(({ what, cut, margin, note }) => ({
      name: what,
      low: (margin?.low ?? cut) * 100,
      value: cut * 100,
      high: (margin?.high ?? cut) * 100,
      words: `${whole.format(cut * 100)}% menos faltas. ${note}`,
    })),
    [0, 10, 20, 30, 40, 50],
    "Queda das faltas em cada estudo de lembrete, em porcentagem.",
  );
  table(
    "cuts-table",
    ["Lembrete", "Queda", "Fonte", "O que saber"],
    CUTS.map(({ what, cut, margin, source, note }) => [
      escaped(what),
      `${whole.format(cut * 100)}%${margin ? ` (${whole.format(margin.low * 100)}% a ${whole.format(margin.high * 100)}%)` : ""}`,
      link(source),
      escaped(note),
    ]),
  );

  const { booked, missed } = business;
  const mine = booked > 0 ? (missed / booked) * 100 : 0;
  const farthest = Math.max(30, Math.ceil(mine / 10) * 10);
  const step = farthest > 60 ? 20 : 10;
  drawRows(
    "rates",
    [
      {
        name: `Você: ${short.format(mine)}%`,
        ...{ low: mine, value: mine, high: mine, mine: true },
        words: `${count(missed, "falta", "faltas")} em ${count(booked, "horário marcado", "horários marcados")}.`,
      },
      ...RATES.map(({ who, rate, note }) => ({
        name: who,
        low: rate.low,
        value: rate.low === rate.high ? rate.low : null,
        high: rate.high,
        words: `${rate.low === rate.high ? short.format(rate.low) : `${short.format(rate.low)}% a ${short.format(rate.high)}`}%. ${note}`,
      })),
    ],
    Array.from({ length: Math.floor(farthest / step) + 1 }, (_, index) => index * step),
    "Faltas a cada 100 horários marcados: a sua taxa e as que já foram medidas.",
  );
  table(
    "rates-table",
    ["Quem", "Faltas a cada 100", "Fonte", "O que saber"],
    RATES.map(({ who, rate, source, note }) => [
      escaped(who),
      rate.low === rate.high
        ? short.format(rate.low)
        : `${short.format(rate.low)} a ${short.format(rate.high)}`,
      link(source),
      escaped(note),
    ]),
  );
}

// ─── O lembrete ─────────────────────────────────────────────────────────────

function drawReminder(business: Business): void {
  const back = recovered(business, REMINDER_CUT);
  const cost = business.booked * REMINDER_PRICE * MONTH;
  const [low, high] = [back.low * MONTH - cost, back.high * MONTH - cost];
  const from = worthwhileFrom(business, REMINDER_CUT_MIDDLE, REMINDER_PRICE);
  say(
    "reminder-title",
    high <= 0
      ? "Com estes números, um lembrete automático não se paga"
      : low <= 0
        ? `Um lembrete automático pode empatar ou devolver até ${money(high)} por mês`
        : `Um lembrete automático devolveria de ${moneyBetween(low, high)} por mês`,
  );
  say(
    "reminder-say",
    `Uma mensagem de lembrete cortou as faltas em cerca de 25% nos estudos com pacientes, com margem de 18% a 32%. Os valores já descontam o custo das mensagens.${from ? ` Aqui, o lembrete se paga se pelo menos 1 em cada ${whole.format(Math.floor(from))} marcados faltar.` : ""}`,
  );
  const figures: [string, string][] = [
    [moneyBetween(back.low * MONTH, back.high * MONTH), "deixam de se perder por mês"],
    [money(cost), "é o custo das mensagens no mês"],
    [moneyBetween(low * 12, high * 12), "é o que sobra em um ano"],
  ];
  find("reminder-figures").innerHTML = figures
    .map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");
  say("fill-say", `Cada falta em que outro cliente entra vale ${exact(marginOf(business))} aqui.`);
}

// ─── Dá para notar? ─────────────────────────────────────────────────────────

const MONTHS_SHOWN = [6, 12, 24, 36, 60];

function drawNotice(business: Business): void {
  const width = find("notice").clientWidth;
  const periods = periodsToNotice(business, REMINDER_CUT_MIDDLE);
  const months = periods === null ? null : periods / MONTH;
  const last = months === null ? 12 : (MONTHS_SHOWN.find((limit) => months * 1.15 <= limit) ?? 60);
  const [height, left, bottom, top] = [250, 44, 34, 14];
  const at = (month: number) => left + (month / last) * (width - left - 16);
  const up = (chance: number) => height - bottom - chance * (height - bottom - top);
  const chanceAt = (month: number) => chanceToNotice(business, REMINDER_CUT_MIDDLE, month * MONTH);

  const steps = Array.from({ length: last * 4 + 1 }, (_, index) => index / 4);
  const path = steps
    .slice(1)
    .map(
      (month, index) =>
        `${index === 0 ? "M" : "L"}${at(month).toFixed(1)} ${up(chanceAt(month)).toFixed(1)}`,
    )
    .join("");
  const every = last <= 12 ? 1 : last <= 24 ? 3 : last <= 36 ? 6 : 12;
  const monthTicks = Array.from({ length: Math.floor(last / every) }, (_, i) => (i + 1) * every);
  const clear = months !== null && months <= last;
  svg(
    "notice",
    width,
    height,
    months === null
      ? "Sem faltas, não há queda para notar."
      : `A chance de notar a diferença sobe com o tempo e chega a 80% em ${short.format(months)} meses de cada lado.`,
    [0, 0.5, 1]
      .map((c) => line(left, up(c), width, up(c)) + text(0, up(c) + 5, percent(c)))
      .join("") +
      `<line x1="${left}" y1="${up(0.8)}" x2="${width}" y2="${up(0.8)}" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="6 4"/>` +
      text(left + 6, up(0.8) - 8, "80%: dá para confiar", 'class="strong"') +
      `<path d="${path}" fill="none" stroke="var(--kept)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` +
      (clear
        ? `<circle cx="${at(months)}" cy="${up(0.8)}" r="6" fill="var(--kept)" stroke="var(--deep)" stroke-width="2"/>`
        : "") +
      monthTicks
        .filter((month) => width > 480 || month % (every * 2) === 0 || last <= 6)
        .map((month) => text(at(month), height - 12, `${month}`, 'text-anchor="middle"'))
        .join("") +
      text(left, height - 12, "meses"),
  );
  const marks = Array.from({ length: last }, (_, index) => index + 1);
  spots.set(
    "notice",
    marks.map((month) => ({
      x: at(month),
      y: up(chanceAt(month)),
      words: `${count(month, "mês", "meses")} antes e ${month} depois: ${percent(chanceAt(month))} de chance de notar`,
    })),
  );
  table(
    "notice-table",
    ["Meses antes, e o mesmo depois", "Chance de notar"],
    marks.map((month) => [String(month), percent(chanceAt(month))]),
  );

  if (months === null) {
    say("notice-title", "Sem faltas, não há o que comparar");
    say("notice-say", "Quando houver alguma, esta parte diz por quanto tempo contar.");
    return;
  }
  const wait = Math.max(1, Math.ceil(months));
  const years = Math.floor(months / 12);
  say(
    "notice-title",
    wait <= 3
      ? `Para saber se o lembrete funcionou, ${wait === 1 ? "basta 1 mês" : `bastam ${wait} meses`} antes e ${wait} depois`
      : years <= 2
        ? `Para saber se o lembrete funcionou, seriam ${wait} meses antes e ${wait} depois`
        : `Para saber se o lembrete funcionou, seriam mais de ${years} anos antes e ${years} depois`,
  );
  say(
    "notice-say",
    wait <= 3
      ? "São tantas faltas que a diferença aparece logo. Anote as faltas de agora: sem o antes, não há comparação."
      : "Com poucas faltas, a queda se confunde com o acaso. Se você já anota as faltas, o antes está pronto. Se não, comece hoje, e não desista do lembrete por causa de um mês ruim.",
  );
}

// ─── A página ───────────────────────────────────────────────────────────────

const FIELDS = ["booked", "missed", "filled", "price", "saved"] as const;

const EXAMPLES: Record<string, Fields> = {
  Salão: { booked: "240", missed: "10", filled: "1", price: "60", saved: "40" },
  Barbearia: { booked: "480", missed: "34", filled: "8", price: "45", saved: "50" },
  Consultório: { booked: "120", missed: "18", filled: "2", price: "220", saved: "5" },
};

const input = (id: (typeof FIELDS)[number]) => find<HTMLInputElement>(id);
const fieldsNow = (): Fields => ({
  booked: input("booked").value,
  missed: input("missed").value,
  filled: input("filled").value,
  price: input("price").value,
  saved: input("saved").value,
});

const MEMORY = "custo-da-falta";
const isExample = (fields: Fields): string | undefined =>
  Object.keys(EXAMPLES).find((name) =>
    FIELDS.every((field) => EXAMPLES[name]?.[field] === fields[field].trim()),
  );

let business: Business | null = null;

function headline(now: Business): void {
  const empty = emptyOf(now);
  const loss = lossOf(now);
  const { booked, missed, price } = now;
  say("sum", money(loss * MONTH));
  if (loss <= 0) {
    say(
      "finding",
      missed === 0
        ? "Ninguém faltou nestas quatro semanas"
        : "Aqui, as faltas não levaram dinheiro",
    );
    say(
      "deck",
      missed === 0
        ? "Anote as próximas faltas aqui para ver quanto custam."
        : empty === 0
          ? "Todas as faltas foram preenchidas com outro cliente."
          : "Com estes números, uma cadeira vazia não custa nada. Confira o preço e a parte que não se gasta.",
    );
    return;
  }
  say("finding", `As faltas levam ${money(loss * MONTH)} por mês daqui`);
  const each = marginOf(now);
  say(
    "deck",
    `${empty === 1 ? "Foi 1 cadeira vazia" : `Foram ${whole.format(empty)} cadeiras vazias`} em ${count(booked, "horário marcado", "horários marcados")}. Cada uma leva ${exact(each)}${each < price ? `, o que sobraria do atendimento, e não os ${exact(price)} do preço` : ""}. Em um ano, são ${money(loss * YEAR)}.`,
  );
}

function draw(): void {
  if (!business) return;
  for (const id of spots.keys()) showSpot(id, null);
  headline(business);
  drawAgenda(business);
  drawChance(business);
  drawResearch(business);
  drawReminder(business);
  drawNotice(business);
}

function update(): void {
  const fields = fieldsNow();
  const problem = problemOf(fields);
  say("problem", problem?.message ?? "");
  for (const field of FIELDS) {
    if (problem?.field === field) input(field).setAttribute("aria-invalid", "true");
    else input(field).removeAttribute("aria-invalid");
  }
  const example = isExample(fields);
  say(
    "intro",
    example
      ? "Os números são de exemplo. Troque pelos seus."
      : "A conta muda enquanto você digita.",
  );
  for (const button of document.querySelectorAll("#examples button")) {
    button.setAttribute("aria-pressed", String(button.textContent === example));
  }
  if (problem) return;
  business = readForm(fields);
  draw();
  try {
    localStorage.setItem(MEMORY, JSON.stringify(fields));
  } catch {
    // Sem onde guardar, a página só não lembra na próxima visita.
  }
}

function fill(fields: Fields): void {
  for (const field of FIELDS) input(field).value = fields[field];
  update();
}

function remembered(): Fields | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(MEMORY) ?? "null");
    if (typeof saved !== "object" || saved === null) return null;
    const entries = new Map<string, unknown>(Object.entries(saved));
    const text = (field: string) => {
      const value = entries.get(field);
      return typeof value === "string" ? value.slice(0, 12) : "";
    };
    const [booked, missed, filled] = [text("booked"), text("missed"), text("filled")];
    const fields = { booked, missed, filled, price: text("price"), saved: text("saved") };
    return problemOf(fields) ? null : fields;
  } catch {
    return null;
  }
}

function summary(now: Business): string {
  const back = recovered(now, REMINDER_CUT);
  const range = missedRange(now);
  return [
    `Em quatro semanas: ${count(now.booked, "horário marcado", "horários marcados")}, ${count(now.missed, "falta", "faltas")}, ${count(now.filled, "preenchida", "preenchidas")}.`,
    `As faltas levam ${money(lossOf(now) * MONTH)} por mês, ou ${money(lossOf(now) * YEAR)} por ano.`,
    `Só pelo acaso, as próximas quatro semanas podem ter ${range.low === 0 ? "até" : `de ${whole.format(range.low)} a`} ${count(range.high, "falta", "faltas")}.`,
    `Um lembrete automático evitaria perder de ${moneyBetween(back.low * MONTH, back.high * MONTH)} por mês, se cortar as faltas como nos estudos em saúde (18% a 32%). As mensagens custam ${money(now.booked * REMINDER_PRICE * MONTH)}.`,
  ].join("\n");
}

find("examples").insertAdjacentHTML(
  "beforeend",
  Object.keys(EXAMPLES)
    .map((name) => `<button type="button">${name}</button>`)
    .join(""),
);
find("examples").addEventListener("click", (event) => {
  const name = event.target instanceof HTMLButtonElement ? event.target.textContent : null;
  const example = name === null ? undefined : EXAMPLES[name];
  if (example) fill(example);
});
find("form").addEventListener("input", update);
find("form").addEventListener("submit", (event) => event.preventDefault());
for (const id of ["cuts", "rates"]) listen(id, "y");
for (const id of ["chance", "notice"]) listen(id, "x");

find("copy").addEventListener("click", () => {
  if (!business) return;
  navigator.clipboard.writeText(summary(business)).then(
    () => say("copied", "Copiado."),
    () => say("copied", "O navegador não deixou copiar."),
  );
});

const watcher = new ResizeObserver(() => draw());
watcher.observe(find("agenda"));

const before = remembered();
if (before) fill(before);
else update();
