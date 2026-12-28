import { findWhen } from "../../../src/lib/when";
import { exactDate, exactTime, readWhen } from "../src/index.ts";

/** O que uma biblioteca entendeu, quando é um dia só ou uma hora só. */
export interface Answer {
  date: string | null;
  time: string | null;
}

export interface Now {
  date: string;
  time: string;
}

export type Reader = (text: string, now: Now) => Answer;

/** As outras bibliotecas só existem depois de um `npm install` nesta pasta. */
const load = async <Module>(name: string): Promise<Module> => (await import(name)) as Module;

const onlyOne = (values: Iterable<string>): string | null => {
  const [first, ...others] = new Set(values);
  return first !== undefined && others.length === 0 ? first : null;
};

const pad = (value: number): string => String(value).padStart(2, "0");

const quando: Reader = (text, now) => {
  const reading = readWhen(text, { now });
  // O rótulo do AgendaIA é o dia citado, mesmo em "não vou poder ir hoje".
  const cited = [reading.wanted, reading.current, reading.unwanted];
  const [wanted = []] = cited.filter((options) => options.length > 0);
  return { date: exactDate({ ...reading, wanted }), time: exactTime({ ...reading, wanted }) };
};

const agendaia: Reader = (text, { date: today }) => {
  const { date = null, time = null } = findWhen(text, today);
  return { date, time };
};

interface ChronoComponents {
  get(name: string): number | null;
  isCertain(name: string): boolean;
}
interface ChronoModule {
  pt: {
    parse(
      text: string,
      reference: Date,
      options: { forwardDate: boolean },
    ): { start: ChronoComponents }[];
  };
}

async function chronoReader(): Promise<Reader> {
  const chrono = await load<ChronoModule>("chrono-node");
  return (text, now) => {
    const reference = new Date(`${now.date}T${now.time}:00`);
    const starts = chrono.pt
      .parse(text, reference, { forwardDate: true })
      .map(({ start }) => start);
    const hasDay = (start: ChronoComponents) =>
      ["day", "weekday", "month"].some((name) => start.isCertain(name));
    const [days, hours] = [
      starts.filter(hasDay),
      starts.filter((start) => start.isCertain("hour")),
    ];
    return {
      date: onlyOne(
        days.map(
          (day) => `${day.get("year")}-${pad(day.get("month") ?? 0)}-${pad(day.get("day") ?? 0)}`,
        ),
      ),
      time: onlyOne(
        hours.map((hour) => `${pad(hour.get("hour") ?? 0)}:${pad(hour.get("minute") ?? 0)}`),
      ),
    };
  };
}

interface RecognizersModule {
  Culture: { Portuguese: string };
  recognizeDateTime(
    text: string,
    culture: string,
    options: number,
    reference: Date,
  ): { resolution?: { values?: { type: string; value?: string }[] } | null }[];
}

async function recognizersReader(): Promise<Reader> {
  const suite = await load<RecognizersModule & { default?: RecognizersModule }>(
    "@microsoft/recognizers-text-suite",
  );
  const { recognizeDateTime, Culture } = suite.default ?? suite;
  return (text, now) => {
    const reference = new Date(`${now.date}T${now.time}:00`);
    const results = recognizeDateTime(text, Culture.Portuguese, 0, reference);
    const dates: string[] = [];
    const times: string[] = [];
    for (const { resolution } of results) {
      // A biblioteca devolve a leitura no passado e a no futuro. Vale a do futuro, a última.
      const last = resolution?.values?.at(-1);
      if (!last?.value) continue;
      if (last.type === "date" || last.type === "datetime") dates.push(last.value.slice(0, 10));
      if (last.type === "time") times.push(last.value.slice(0, 5));
      if (last.type === "datetime") times.push(last.value.slice(11, 16));
    }
    return { date: onlyOne(dates), time: onlyOne(times) };
  };
}

export const readers = async (): Promise<[name: string, read: Reader][]> => [
  ["Quando", quando],
  ["AgendaIA (`when.ts`)", agendaia],
  ["Microsoft Recognizers 1.3.1", await recognizersReader()],
  ["chrono-node 2.10.3 (`pt`)", await chronoReader()],
];
