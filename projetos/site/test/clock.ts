/** Uma segunda-feira comum, às 13h de Brasília: longe de feriado e da virada do dia. */
export const MONDAY = new Date("2027-03-08T13:00:00-03:00");

/** Um relógio parado: quem o faz andar é a própria demonstração, um milésimo por vez. */
export const stoppedAt = (instant: Date) => () => instant;
