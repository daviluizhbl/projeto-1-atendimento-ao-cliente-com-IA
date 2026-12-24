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
