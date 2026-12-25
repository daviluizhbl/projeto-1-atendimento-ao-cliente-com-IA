/** Hora no relógio do negócio: "09:00". */
export function formatTime(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}

/** Dia no calendário do negócio, pronto para abrir uma linha: "Quinta-feira, 24 de dezembro". */
export function formatDay(instant: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(instant);
  return day.charAt(0).toUpperCase() + day.slice(1);
}

/** Dia curto, para o meio de uma frase: "quinta-feira, 24/12". */
export const formatShortDay = (instant: Date, timezone: string): string =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  }).format(instant);

/** "quinta-feira, 24/12, às 09:00". */
export const formatDayAndTime = (instant: Date, timezone: string): string =>
  `${formatShortDay(instant, timezone)}, às ${formatTime(instant, timezone)}`;

/** Centavos de real: "R$ 70,00". */
export const formatPrice = (cents: number): string =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
    .format(cents / 100)
    // O Intl separa com espaço inquebrável, que não casa com o que se digita ou se busca.
    .replace(/\s/g, " ");

/** Telefone brasileiro como se escreve: "(11) 98888-7777". Os outros ficam como vieram. */
export function formatPhone(phone: string): string {
  const [, area, prefix, suffix] = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(phone) ?? [];
  return area ? `(${area}) ${prefix}-${suffix}` : phone;
}

interface Contact {
  name: string | null;
  phone: string | null;
}

/** Quem é, em uma linha: "Duda · (11) 98888-7777". Pelo WhatsApp se chega sem nome e sem telefone. */
export const formatContact = ({ name, phone }: Contact): string =>
  [name, phone && formatPhone(phone)].filter(Boolean).join(" · ") || "Cliente sem nome";

/** "45 min", "1 h", "1 h 30 min", "2 dias". */
export function formatDuration(minutes: number): string {
  if (minutes >= DAY_MINUTES && minutes % DAY_MINUTES === 0) {
    const days = minutes / DAY_MINUTES;
    return days === 1 ? "1 dia" : `${days} dias`;
  }
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const DAY_MINUTES = 24 * 60;

/** Minutos desde a meia-noite: 540 vira "09:00". */
export const formatMinute = (minute: number): string =>
  [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");

/** Data AAAA-MM-DD, sem fuso: é um dia do calendário, e não um instante. */
export const formatDate = (date: string, style: "long" | "short" = "long"): string =>
  style === "long"
    ? formatDay(new Date(`${date}T12:00:00Z`), "UTC")
    : formatShortDay(new Date(`${date}T12:00:00Z`), "UTC");

const formatCalendarDate = (date: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", ...options }).format(
    new Date(`${date}T12:00:00Z`),
  );

/** Data AAAA-MM-DD sem o dia da semana: "24 de dezembro". */
export const formatDayMonth = (date: string): string =>
  formatCalendarDate(date, { day: "numeric", month: "long" });

/** O dia da semana em três letras: "qui". */
export const formatWeekday = (date: string): string =>
  formatCalendarDate(date, { weekday: "short" }).replace(".", "");
