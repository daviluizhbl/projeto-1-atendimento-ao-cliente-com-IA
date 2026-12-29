// O que cada cliente acha que tem marcado, só pelo que lhe disseram. No fim do dia isto precisa ser
// igual à agenda: é a conferência que mais importa, porque é por ela que a pessoa sai de casa.

import type { Saying, Visit } from "./reading.ts";
import { MINUTE } from "./timeline.ts";

export const isSame = (a: Visit, b: Visit): boolean =>
  a.at === b.at && a.service === b.service && a.professional === b.professional;

const without = (visits: readonly Visit[], gone: Visit): Visit[] =>
  visits.filter((visit) => !isSame(visit, gone));

const withOne = (visits: readonly Visit[], added: Visit): Visit[] =>
  [...without(visits, added), added].sort((a, b) => a.at - b.at);

export interface Learned {
  visits: Visit[];
  /** O aviso não disse qual horário mudou, e havia mais de um que poderia ser. */
  isAmbiguous?: boolean;
}

/**
 * O que muda na cabeça da pessoa ao ler uma frase do robô. `moving`: o horário que ela acabou de
 * aceitar trocar, porque "Remarcado" só diz o novo.
 */
export function learn(visits: readonly Visit[], saying: Saying, moving: Visit | null): Learned {
  const { kind } = saying;
  if (kind === "booked" || kind === "won") return { visits: withOne(visits, saying.visit) };
  if (kind === "cancelled") return { visits: without(visits, saying.visit) };
  if (kind === "rescheduled") {
    return { visits: withOne(moving ? without(visits, moving) : visits, saying.to) };
  }
  if (kind === "notice") return learnNotice(visits, saying.change, saying.visit);
  return { visits: [...visits] };
}

function learnNotice(
  visits: readonly Visit[],
  change: "booked" | "rescheduled" | "cancelled",
  visit: Visit,
): Learned {
  if (change === "booked") return { visits: withOne(visits, visit) };
  if (change === "cancelled") return { visits: without(visits, visit) };
  // Já sabia, por telefone: a troca não é outra vez.
  if (visits.some((each) => isSame(each, visit))) return { visits: [...visits] };
  const same = visits.filter(({ service }) => service === visit.service);
  const [old] = same;
  if (!old) return { visits: withOne(visits, visit) };
  const nearest = same.reduce((best, each) =>
    Math.abs(each.at - visit.at) < Math.abs(best.at - visit.at) ? each : best,
  );
  return { visits: withOne(without(visits, nearest), visit), isAmbiguous: same.length > 1 };
}

/** O que alguém do negócio conta na hora: sai um horário, entra outro, ou as duas coisas. */
export interface News {
  gone?: Visit;
  gained?: Visit;
}

/** O que ela soube por telefone, no balcão ou pela página, e quando. */
export interface Told extends News {
  at: number;
}

export const revise = (visits: readonly Visit[], { gone, gained }: News): Visit[] => {
  const left = gone ? without(visits, gone) : [...visits];
  return gained ? withOne(left, gained) : left;
};

/** O aviso do que se combinou ao telefone sai logo depois, e conta a mesma coisa. */
const ECHO = MINUTE;

/** O que alguém disse a ela depois de a mensagem ter saído. */
const toldSince = (told: readonly Told[], { kind, sentAt = Infinity }: Saying): Told[] => {
  const since = kind === "notice" ? sentAt - ECHO : sentAt;
  return told.filter(({ at }) => at >= since);
};

/** Uma mensagem lida só agora não desfaz o que ela soube depois de a mensagem ter saído. */
export const keepWhatWasTold = (
  visits: readonly Visit[],
  told: readonly Told[],
  saying: Saying,
): Visit[] => toldSince(told, saying).reduce<Visit[]>(revise, [...visits]);

/** Se já lhe tinham contado, por telefone, o que aconteceu com este horário. */
export const wasTold = (told: readonly Told[], saying: Saying, visit: Visit): boolean =>
  toldSince(told, saying).some(({ gone, gained }) =>
    [gone, gained].some((each) => each !== undefined && isSame(each, visit)),
  );

/** O que a pessoa acha que tem e não tem, e o que tem sem saber. */
export function compare(believed: readonly Visit[], actual: readonly Visit[]) {
  return {
    ghosts: believed.filter((visit) => !actual.some((each) => isSame(visit, each))),
    surprises: actual.filter((visit) => !believed.some((each) => isSame(visit, each))),
  };
}
