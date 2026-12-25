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
