// Um mês inteiro de um negócio, do cadastro à última conferência.

import { createHash } from "node:crypto";
import "./env.ts";
import { createInterpreterFromEnv } from "@/server/modules/ai/interpreter";
import { receiveNotification } from "@/server/modules/conversations/webhook-intake";
import { fakeProvider } from "@/server/modules/messaging/fake-provider";
import { getEnv } from "@/server/platform/config/env";
import { getLogger } from "@/server/platform/logging/logger";
import { createHandlers } from "@/worker/handlers";
import { z } from "zod";
import { between } from "../../comum/sorteio.ts";
import { Agenda } from "./agenda.ts";
import { Audit } from "./audit.ts";
import { Clientele } from "./clientele.ts";
import { planCommotion } from "./commotion.ts";
import { Contention, type Contended } from "./contention.ts";
import { recreateDatabase, saveShop } from "./database.ts";
import { Desk } from "./desk.ts";
import { Ledger, type Author } from "./ledger.ts";
import { addDays, instantOf, localOf } from "./local.ts";
import { CALM, Network, type Faults } from "./network.ts";
import { gatherAt, inPool, isRush, PACES, type Pace } from "./pace.ts";
import { Page } from "./page.ts";
import { People } from "./people.ts";
import { PLANS, shopFrom, type PlanName } from "./plans.ts";
import { Promises } from "./promises.ts";
import { Record as Log } from "./record.ts";
import { Rules } from "./rules.ts";
import { planScrambles } from "./scramble.ts";
import type { Shop } from "./shop.ts";
import { streamOf } from "./streams.ts";
import { Team } from "./team.ts";
import { DAY, HOUR, Timeline, type Task } from "./timeline.ts";
import { Verdicts } from "./verdicts.ts";
import { setClock } from "./virtual-date.ts";
import { Waitlist } from "./waitlist.ts";
import { seedIds } from "./virtual-random.ts";
import { keepTidy, Worker } from "./worker.ts";

export interface MonthOptions {
  plan: PlanName;
  seed: number;
  days: number;
  faults: Faults;
  pace?: Pace;
  /** O primeiro dia. */
  from?: string;
  onDay?: (date: string, log: Log) => void;
}

export interface Month {
  shop: Shop;
  log: Log;
  agenda: Agenda;
  network: Network;
  /** Um resumo de tudo o que aconteceu: dois meses com a mesma semente têm o mesmo. */
  digest: string;
  /** Quanto as transações disputaram. Nulo se era uma de cada vez. */
  contended: Contended | null;
}

const receivedSchema = z.object({ conversationId: z.string() });

export async function runMonth({
  plan,
  seed,
  days,
  faults,
  pace = PACES.normal,
  from = "2027-03-01",
  onDay,
}: MonthOptions): Promise<Month> {
  const timeline = new Timeline(instantOf(from, 6 * 60));
  setClock(() => timeline.now);
  seedIds(seed);
  const stream = (name: string) => streamOf(seed, `${plan} ${name}`);
  const until = instantOf(addDays(from, days), 0);
  const log = new Log();

  listenToWarnings(log, timeline);

  const shop = shopFrom(PLANS[plan], stream("negócio"));
  const admin = await recreateDatabase();
  await saveShop(admin, shop);

  const isCrowded = isRush(pace);
  const gather = gatherAt(shop, pace);
  const verdicts = new Verdicts(timeline, log, isCrowded);
  const rules = new Rules(shop);
  const agenda = new Agenda(admin, shop, timeline, pace.width);
  const people = new People(admin, shop);
  const ledger = new Ledger({ admin, agenda, rules, people, log, timeline });
  /** Uma coisa de cada vez: o que mudou agora foi `author` quem mudou. */
  const check = async (author: Author): Promise<void> => {
    if (!isCrowded) await ledger.check(author);
  };
  const network = new Network({
    timeline,
    random: stream("rede"),
    faults,
    log,
    number: shop.number,
    hook: async (body) => {
      await receiveNotification(body, new Date(timeline.now));
      wake();
    },
  });
  // O código da página pública sai direto, sem passar pelo worker.
  Object.assign(fakeProvider, { send: network.provider.send });
  const page = new Page({ shop, timeline, log, random: stream("página") });
  await page.forgetLimits();
  const promises = new Promises({ admin, shop, rules, agenda, people, timeline, log });
  const waitlist = new Waitlist({ admin, shop, rules, agenda, timeline, log });
  const done = new Set<string>();
  const workers = Array.from(
    { length: pace.workers },
    (_, index) =>
      new Worker({
        timeline,
        random: stream(index === 0 ? "worker" : `worker ${index + 1}`),
        admin,
        log,
        handlers: createHandlers(createInterpreterFromEnv(getEnv())),
        provider: network.provider,
        hands: pace.hands,
        done,
        crash: faults.crash,
        onCrash: (eventId) => network.interrupt(eventId),
        onProcessed: async ({ type, payload, lastError }) => {
          if (lastError) log.count(`tentativa que falhou: ${lastError}`);
          await check(type === "conversation.received" ? "chat" : "system");
          if (type === "agenda.released" || type === "waitlist.returned") {
            await verdicts.soon(({ isQuiet }) => waitlist.check(isQuiet));
          }
          if (type !== "conversation.received") return;
          const { conversationId } = receivedSchema.parse(payload);
          await verdicts.ifQuiet("a frase do robô", () => promises.check(conversationId));
        },
      }),
  );
  keepTidy(timeline);
  const waking = stream("varredura");
  /** Há o que fazer: a varredura seguinte vem em até um segundo, como na vida. */
  const wake = (): void => {
    const at = timeline.now + between(waking, 300, 1_300);
    // Todos na mesma hora, para disputarem os mesmos eventos.
    for (const worker of workers) worker.wakeAt(at);
  };
  const desk = new Desk({
    shop,
    rules,
    agenda,
    timeline,
    log,
    random: stream("balcão"),
    verdicts,
    doubled: pace.doubled,
    check,
    wake,
  });
  const team = new Team({
    shop,
    rules,
    agenda,
    people,
    desk,
    network,
    timeline,
    log,
    random: stream("equipe"),
    wake,
    verdicts,
    attendants: pace.attendants,
    gather,
  });
  const surroundings = {
    timeline,
    network,
    log,
    knownTexts: new Set(shop.answers.map(({ answer }) => answer)),
    shop,
    call: (person: Parameters<Team["answerPhone"]>[0]) => team.answerPhone(person),
    offline: faults.offline,
    isCalm: faults === CALM,
    isOpen: (at: number) => {
      const { weekday, minute } = localOf(at);
      return shop.hours.some(
        ({ weekday: day, from, to }) => day === weekday && from <= minute && minute < to,
      );
    },
  };
  const clientele = new Clientele({
    shop,
    rules,
    agenda,
    people,
    desk,
    page,
    team,
    timeline,
    log,
    seed,
    surroundings,
    until,
    verdicts,
    pace,
    gather,
  });
  ledger.onBooked = (row) => {
    team.expectVisit(row);
    void clientele.expectChange(row);
  };
  const audit = new Audit({ admin, shop, agenda, people, network, timeline, log });

  clientele.start();
  team.start();
  team.planWeek();
  planMonth(team, shop, timeline, stream("mês"));
  if (pace.burst !== null) {
    planCommotion({ team, shop, timeline, random: stream("confusão"), burst: pace.burst, until });
  }
  planScrambles({
    shop,
    rules,
    agenda,
    people,
    page,
    desk,
    team,
    timeline,
    log,
    random: stream("disputa"),
    perDay: pace.scrambles,
    gather,
    until,
  });
  const everyNight = (): void => {
    const { date } = localOf(timeline.now);
    const at = instantOf(addDays(date, 1), 3 * 60 + 40);
    timeline.alone(at, "conferência da madrugada", async () => {
      await audit.beliefs();
      await page.forgetLimits();
      onDay?.(localOf(timeline.now).date, log);
      everyNight();
    });
  };
  everyNight();
  const everyMorning = (): void => {
    const { date } = localOf(timeline.now);
    const at = instantOf(addDays(date, 1), 11 * 60 + 40);
    timeline.alone(at, "conferência da espera", async () => {
      await waitlist.audit();
      everyMorning();
    });
  };
  everyMorning();

  let rulesSeen = rules.changes;
  /** O fim de uma janela da correria: com tudo parado, confere o que aconteceu nela. */
  const settle = async (): Promise<void> => {
    if (!isCrowded) return;
    const changes = await ledger.check();
    const isQuiet = changes === 0 && rules.changes === rulesSeen;
    rulesSeen = rules.changes;
    await verdicts.settle({ end: timeline.now, isQuiet });
  };
  const contention = isCrowded ? new Contention(admin) : null;
  // Um dia a mais, para as conversas do último terminarem.
  await play({ timeline, end: until + DAY, log, crowd: pace.crowd, width: pace.width, settle });
  const contended = contention && (await contention.stop());
  if (contended && contended.deadlocks > 0) {
    const detail = `${contended.deadlocks}`;
    log.report({ at: timeline.now, level: "broken", rule: "o banco desfez um impasse", detail });
  }
  await ledger.check();
  await audit.beliefs();
  await audit.leftovers();
  await audit.reminders();
  audit.deliveries();
  await admin.$disconnect();
  return { shop, log, agenda, network, digest: digestOf(log, agenda), contended };
}

/** O que o AgendaIA escreveria no log vira contagem. Impasse entre transações é sempre defeito. */
function listenToWarnings(log: Log, timeline: Timeline): void {
  const listen = (...parts: unknown[]): void => {
    const message = parts.find((part) => typeof part === "string") ?? "sem texto";
    log.count(`o AgendaIA avisou: ${message}`);
    if (!message.startsWith("impasse")) return;
    log.report({ at: timeline.now, level: "broken", rule: message, detail: "" });
  };
  Object.assign(getLogger(), { warn: listen, error: listen, fatal: listen });
}

interface Play {
  timeline: Timeline;
  end: number;
  log: Log;
  /** Quantas tarefas correm juntas, no máximo, e quanto tempo separa a primeira da última. */
  crowd: number;
  width: number;
  /** Chamado depois de cada leva, com tudo parado. */
  settle: () => Promise<void>;
}

/** Na ordem do relógio: uma tarefa de cada vez, ou uma janela inteira ao mesmo tempo. */
async function play({ timeline, end, log, crowd, width, settle }: Play): Promise<void> {
  const run = async (task: Task): Promise<void> => {
    try {
      await timeline.run(task);
    } catch (error) {
      const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
      const rule = `erro inesperado em "${task.label}"`;
      log.report({ at: task.at, level: "broken", rule, detail });
    }
  };
  while (timeline.next !== null && timeline.next < end) {
    await inPool(timeline.takeWindow(width), crowd, run);
    await settle();
  }
}

/** O que acontece uma vez no mês: um feriado que ninguém lembrou, e uma mudança de turno. */
function planMonth(team: Team, shop: Shop, timeline: Timeline, random: () => number): void {
  const { now } = timeline;
  timeline.after(9 * DAY + 4 * HOUR, "lembrou do feriado", async () => {
    await team.closeOn(addDays(localOf(timeline.now).date, 5), "Aniversário da cidade");
  });
  const professional = shop.team[Math.floor(random() * shop.team.length)];
  if (!professional) return;
  timeline.at(now + 16 * DAY + 5 * HOUR, "muda os turnos", () => {
    // Entra uma hora mais tarde, todos os dias.
    const shifts = professional.shifts
      .map((shift) => ({ ...shift, from: shift.from === 0 ? 0 : shift.from + 60 }))
      .filter(({ from, to }) => from < to);
    return team.changeShifts(professional, shifts, professional.breaks);
  });
}

function digestOf(log: Log, agenda: Agenda): string {
  const hash = createHash("sha256");
  for (const { at, who, voice, text } of log.lines) hash.update(`${at}|${who}|${voice}|${text}\n`);
  for (const row of agenda.rows.values()) {
    // Os IDs mudam a cada vez: ficam de fora.
    hash.update(
      JSON.stringify({ ...row, id: "", customerId: "", replaces: row.replaces !== null }),
    );
  }
  return hash.digest("hex").slice(0, 16);
}
