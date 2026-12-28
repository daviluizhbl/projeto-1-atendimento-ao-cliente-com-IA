import { money, whole } from "../../comum/numero.ts";
import { MONTH, recovered, worthwhileFrom, type Business } from "./model.ts";
import { REMINDER_CUT, REMINDER_CUT_MIDDLE, REMINDER_PRICE } from "./research.ts";

export const moneyBetween = (low: number, high: number): string =>
  money(low) === money(high) ? money(high) : `${money(low)} a ${money(high)}`;

export interface ReminderWords {
  title: string;
  explained: string;
  /** Cada valor e o que ele é. */
  figures: [value: string, label: string][];
}

/** O que a página diz do lembrete. O título e os números saem da mesma conta. */
export function reminderWords(business: Business): ReminderWords {
  const back = recovered(business, REMINDER_CUT);
  const cost = business.booked * REMINDER_PRICE * MONTH;
  const [low, high] = [back.low * MONTH - cost, back.high * MONTH - cost];
  const from = worthwhileFrom(business, REMINDER_CUT_MIDDLE, REMINDER_PRICE);
  const title =
    high <= 0
      ? "Com estes números, um lembrete automático não se paga"
      : low < 0
        ? `Um lembrete automático pode custar até ${money(-low)} ou devolver até ${money(high)} por mês`
        : `Um lembrete automático devolveria de ${moneyBetween(low, high)} por mês`;
  const threshold =
    from === null
      ? ""
      : ` Com a queda de 25%, ele se paga se pelo menos 1 em cada ${whole(Math.floor(from))} marcados faltar.`;
  return {
    title,
    explained: `Uma mensagem de lembrete cortou as faltas em cerca de 25% nos estudos com pacientes, com margem de 18% a 32%. Os valores já descontam o custo das mensagens.${threshold}`,
    figures: [
      [moneyBetween(back.low * MONTH, back.high * MONTH), "deixam de se perder por mês"],
      [money(cost), "é o custo das mensagens no mês"],
      [moneyBetween(low * 12, high * 12), "é o que sobra em um ano"],
    ],
  };
}
