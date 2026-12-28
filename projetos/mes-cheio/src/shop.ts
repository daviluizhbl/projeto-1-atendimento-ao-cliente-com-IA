// Um negócio como o simulador o conhece. É dele que sai o cadastro gravado no banco e também a
// conta independente de quando dá para marcar: as duas coisas partem do mesmo papel.

/** Um intervalo que se repete toda semana, em minutos desde a meia-noite. */
export interface Weekly {
  weekday: number;
  from: number;
  to: number;
}

export interface Service {
  id: string;
  name: string;
  minutes: number;
  cents: number;
  /** Tempo tomado da agenda antes e depois do atendimento. */
  before: number;
  after: number;
  /** Com quantos minutos de antecedência o cliente precisa marcar. */
  notice: number;
  /** Até quantos dias à frente. */
  reach: number;
}

export interface Professional {
  id: string;
  name: string;
  shifts: Weekly[];
  breaks: Weekly[];
  /** Os IDs dos serviços que faz. */
  does: ReadonlySet<string>;
}

/** Quem usa o painel. */
export interface Member {
  id: string;
  role: "owner" | "staff";
}

export interface Shop {
  id: string;
  slug: string;
  name: string;
  assistant: string;
  address: string;
  payment: string;
  /** O número de WhatsApp, como a Meta o conhece. */
  number: string;
  channelId: string;
  hours: Weekly[];
  services: Service[];
  team: Professional[];
  members: Member[];
  /** Dias fechados desde o começo: data e nome. */
  holidays: [date: string, name: string][];
  answers: { title: string; keywords: string[]; answer: string }[];
  /** Quanto da agenda os pedidos procuram encher. Acima de 1, falta lugar. */
  demand: number;
}

export const STEP = 15;
/** Com quantos minutos de antecedência o cliente ainda cancela ou remarca. */
export const CHANGE_NOTICE = 120;
/** Quantos horários futuros um cliente pode ter. */
export const MAX_UPCOMING = 10;
