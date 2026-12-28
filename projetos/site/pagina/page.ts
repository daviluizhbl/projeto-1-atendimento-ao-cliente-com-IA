import { formatDate, formatTime } from "@/lib/format";
import { addDaysToDate, daysBetween, localDate } from "@/lib/time";
import { DAYS_AHEAD, TIMEZONE } from "../demo/business.ts";
import { Demo, type Line } from "../demo/demo.ts";
import { escaped, find, wait, wantsStillness } from "./dom.ts";
import { drawDay, hoursOf } from "./sheet.ts";
import {
  captionOf,
  openingLine,
  reasonOf,
  suggestionsFor,
  weekdayName,
  type Moment,
} from "./words.ts";

/** Para onde vai quem quiser conversar: um endereço `mailto:` ou `https:`. Vazio, o botão some. */
const CONTACT = "";

const SERVICE = "Corte + barba";
/** Tempo de o olho ver que a resposta veio depois. */
const TYPING_MS = 480;

const chat = find("chat");
const message = find<HTMLInputElement>("message");

let demo = new Demo();
/** O dia que a folha mostra. */
let day = demo.today();
const shown = new Set<string>();

// ─── A conversa ───────────────────────────────────────────────────────────────

/** Uma coisa por vez: o próximo toque espera a resposta do anterior. */
let turn: Promise<void> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  turn = turn.then(work).catch((error: unknown) => {
    console.error(error);
    addAside("A demonstração parou aqui. Toque em Recomeçar para tentar de novo.");
  });
  return turn;
}

const add = (html: string): void => {
  chat.insertAdjacentHTML("beforeend", html);
  chat.scrollTo({ top: chat.scrollHeight, behavior: wantsStillness() ? "auto" : "smooth" });
};
const addAside = (text: string): void => add(`<p class="aside">${escaped(text)}</p>`);

let lastDay = "";
function addLine({ id, from, text, at }: Line): void {
  shown.add(id);
  const date = localDate(at, TIMEZONE);
  if (lastDay && date !== lastDay) addAside(`${formatDate(date)}, ${formatTime(at, TIMEZONE)}`);
  lastDay = date;
  const isYours = from === "visitor";
  add(
    `<p class="bubble${isYours ? " yours" : ""}">${
      isYours ? '<span class="sr">Você: </span>' : ""
    }${escaped(text)}</p>`,
  );
}

/** Mostra o que há de novo. A resposta chega um instante depois da mensagem. */
async function revealLines(): Promise<void> {
  const fresh = demo.lines().filter(({ id }) => !shown.has(id));
  const isYours = ({ from }: Line) => from === "visitor";
  fresh.filter(isYours).forEach(addLine);
  const replies = fresh.filter((line) => !isYours(line));
  if (replies.length === 0) {
    if (fresh.length > 0) {
      addAside(demo.waiting() ? "O robô não responde: quem cuida agora é a equipe." : "Lida.");
    }
    return;
  }
  add('<p class="bubble typing" aria-hidden="true"><i></i><i></i><i></i></p>');
  await wait(TYPING_MS);
  chat.querySelector(".typing")?.remove();
  replies.forEach(addLine);
}

function momentOf(): Moment {
  const [next] = demo.visitorAppointments();
  return {
    asked: demo.asked(),
    waiting: demo.waiting(),
    booked: next ? { date: next.date, time: formatTime(next.startsAt, TIMEZONE) } : null,
    lastReply: demo.lines().findLast(({ from }) => from === "business")?.text ?? "",
  };
}

const send = (text: string): Promise<void> =>
  inTurn(async () => {
    await demo.say(text);
    await revealLines();
    draw();
  });

// ─── A folha da agenda ────────────────────────────────────────────────────────

/** Como o horário de quem visita estava na última vez que a folha foi desenhada. */
let written = "";

function drawSheet(moment: Moment): void {
  const { asked, waiting, booked } = moment;
  const columns = demo.sheet(day);
  const sheet = find("day");
  sheet.innerHTML = drawDay(columns, asked);
  const { first, last } = hoursOf(columns);
  sheet.style.setProperty("--first", String(first));
  sheet.style.setProperty("--last", String(last));
  find("day-name").textContent = formatDate(day);
  const today = demo.today();
  find<HTMLButtonElement>("day-before").disabled = day <= today;
  find<HTMLButtonElement>("day-after").disabled = daysBetween(today, day) >= DAYS_AHEAD;
  find("caption").textContent = captionOf(moment);

  find("note").hidden = !waiting;
  if (waiting) {
    find("note-reason").textContent = reasonOf(waiting);
    find("note-text").textContent = waiting.draft;
    find("note-draft").hidden = waiting.draft === null;
    find("note-urgent").hidden = !waiting.isUrgent;
  }

  const reminder = demo.nextReminder();
  const skip = find("skip");
  skip.hidden = !reminder || !booked || asked !== null || waiting !== null;
  if (reminder) {
    const date = localDate(reminder, TIMEZONE);
    const when = `${weekdayName(date)}, ${formatTime(reminder, TIMEZONE)}`;
    skip.textContent = `Adiantar até o lembrete (${when})`;
  }

  centerOn(sheet.querySelector<HTMLElement>(".ghost, .yours"));
  writeDown(sheet.querySelector<HTMLElement>(".yours"));
}

/** No celular a folha aparece por uma janela, que acompanha o horário da conversa. */
function centerOn(block: HTMLElement | null): void {
  const [frame, sheet] = [find("window"), find("day")];
  const top = block ? block.getBoundingClientRect().top - sheet.getBoundingClientRect().top : 0;
  const most = Math.max(0, sheet.offsetHeight - frame.offsetHeight);
  const shift = Math.min(most, Math.max(0, top - frame.offsetHeight / 2));
  sheet.style.setProperty("--shift", String(Math.round(shift)));
}

/** O horário que acaba de mudar é escrito com a caneta, ou marcado com o marca-texto. */
function writeDown(block: HTMLElement | null): void {
  const [appointment] = demo.visitorAppointments();
  const isUnconfirmed = block?.classList.contains("unconfirmed") ?? false;
  const now = appointment ? `${appointment.id} ${appointment.startsAt} ${isUnconfirmed}` : "";
  const hasChanged = now !== written && block !== null;
  written = now;
  if (!hasChanged || !block) return;
  block.classList.add("fresh");
  if (wantsStillness()) return;

  const tool = find<SVGSVGElement>(isUnconfirmed ? "highlighter" : "pen");
  const { transform: rest, display } = getComputedStyle(tool);
  if (display === "none") return;
  // A ponta fica no meio da borda esquerda do desenho deitado, que é o eixo da rotação.
  tool.style.transform = "none";
  const [tip, target] = [tool.getBoundingClientRect(), block.getBoundingClientRect()];
  tool.style.transform = "";
  const y = target.top + target.height / 2 - (tip.top + tip.height / 2);
  const at = (x: number, angle: number) =>
    `translate(${x - tip.left}px, ${y}px) rotate(${angle}deg)`;
  tool.animate(
    [
      { transform: rest, easing: "cubic-bezier(.4, 0, .2, 1)" },
      { transform: at(target.left, -38), offset: 0.28, easing: "cubic-bezier(.3, 0, .3, 1)" },
      { transform: at(target.right - 4, -30), offset: 0.69, easing: "cubic-bezier(.5, 0, .2, 1)" },
      { transform: rest },
    ],
    { duration: 1500 },
  );
}

// ─── A leitura ────────────────────────────────────────────────────────────────

/** Os campos da última frase que pedia um horário. Ficam na página depois do "sim". */
function drawReading(): void {
  const request = demo.lastRequest();
  if (!request) return;
  const { said, service, professional, date, time } = request;
  find("said").textContent = said;
  const fields = {
    service,
    professional: professional === "tanto faz" ? "Tanto faz" : professional,
    date: date && formatDate(date),
    time,
  };
  for (const [name, value] of Object.entries(fields)) {
    find(`field-${name}`).textContent = value ?? "A frase não diz";
  }
}

function drawChips(moment: Moment): void {
  const suggestions = suggestionsFor(moment);
  find("chips").innerHTML = suggestions
    .map(({ label, text }) => {
      const kind = label === "Sim" ? ' class="main"' : "";
      return `<button type="button" data-text="${escaped(text)}"${kind}>${escaped(label)}</button>`;
    })
    .join("");
}

function draw(): void {
  const moment = momentOf();
  day = moment.asked?.date ?? moment.booked?.date ?? day;
  drawSheet(moment);
  drawChips(moment);
  drawReading();
  const now = demo.now();
  const today = weekdayName(localDate(now, TIMEZONE));
  find("clock").textContent = `${today}, ${formatTime(now, TIMEZONE)}`;
  // Os botões de baixo cresceram ou encolheram: a última mensagem continua à vista.
  chat.scrollTop = chat.scrollHeight;
}

// ─── Começar ──────────────────────────────────────────────────────────────────

/** Abre com a pergunta já feita: falta só o "sim" de quem visita. */
const start = (): Promise<void> =>
  inTurn(async () => {
    demo = new Demo();
    shown.clear();
    [written, lastDay, chat.innerHTML] = ["", "", ""];
    const today = demo.today();
    // Com mais de um dia pela frente, dá para ver o lembrete da véspera.
    const free = await demo.freeTime(SERVICE, { from: addDaysToDate(today, 2), earliest: "15:00" });
    await demo.say(openingLine(free, today));
    demo.lines().forEach(addLine);
    day = free.date;
    draw();
  });

/** O botão some com a resposta: quem usa o teclado continua no campo ao lado. */
function keepFocusFrom(button: HTMLElement): void {
  if (document.activeElement === button && button.matches(":focus-visible")) message.focus();
}

find("compose").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = message.value.trim();
  if (!text) return;
  message.value = "";
  void send(text);
});

find("chips").addEventListener("click", ({ target }) => {
  const button = (target as Element).closest<HTMLButtonElement>("button[data-text]");
  if (!button) return;
  keepFocusFrom(button);
  const { text } = button.dataset;
  void (text ? send(text) : start());
});

find("restart").addEventListener("click", () => void start());
find("skip").addEventListener("click", ({ currentTarget }) => {
  keepFocusFrom(currentTarget as HTMLElement);
  void inTurn(async () => {
    const before = demo.lines().length;
    await demo.skipToReminder();
    await revealLines();
    if (demo.isOptedOut() && demo.lines().length === before) {
      addAside("O lembrete não saiu, porque você respondeu PARAR.");
    }
    draw();
  });
});

const turnPage = (days: number) => () => {
  day = addDaysToDate(day, days);
  drawSheet(momentOf());
};
find("day-before").addEventListener("click", turnPage(-1));
find("day-after").addEventListener("click", turnPage(1));
find("whole").addEventListener("click", ({ currentTarget }) => {
  const isWhole = find("window").classList.toggle("whole");
  (currentTarget as Element).setAttribute("aria-expanded", String(isWhole));
  (currentTarget as Element).textContent = isWhole ? "Ver só um pedaço" : "Ver o dia inteiro";
});

const goToChat = (): void => find("conversa").scrollIntoView({ block: "start" });

/** Cada caso é um teste à parte: depois de um que parou na equipe, começa outra conversa. */
async function tryOut(text: string): Promise<void> {
  goToChat();
  if (demo.waiting()) await start();
  await send(text);
}
find("cases").addEventListener("click", ({ target }) => {
  const button = (target as Element).closest("button");
  const text = button?.closest("li")?.querySelector("q")?.textContent;
  if (text) void tryOut(text);
});
find("try-ok").addEventListener("click", () => {
  void (async () => {
    goToChat();
    if (!demo.asked()) await start();
    await send("ok");
  })();
});

for (const link of document.querySelectorAll("[data-try]")) {
  // No celular, pôr o cursor no campo abriria o teclado em cima da conversa.
  link.addEventListener("click", () => {
    if (matchMedia("(pointer: fine)").matches) message.focus({ preventScroll: true });
  });
}
for (const link of document.querySelectorAll("#menu a")) {
  link.addEventListener("click", () => find("menu").removeAttribute("open"));
}
if (CONTACT) {
  const contact = find<HTMLAnchorElement>("contact");
  [contact.href, contact.hidden] = [CONTACT, false];
}
addEventListener("resize", () => centerOn(document.querySelector("#day .ghost, #day .yours")));

void start();
