/** O que as telas da agenda precisam saber para marcar, remarcar e bloquear. */
export interface AgendaSetup {
  timezone: string;
  /** A data de hoje no negócio, AAAA-MM-DD. */
  today: string;
  /** Quais agendas a pessoa pode alterar. */
  writes: { kind: "all" } | { kind: "own"; professionalId: string } | { kind: "none" };
  /** Quem atende, entre os que ela pode alterar. */
  professionals: Named[];
  services: ServiceOption[];
  /** Se ela pode procurar no cadastro de clientes. */
  seesCustomers: boolean;
}

export interface Named {
  id: string;
  name: string;
}

export interface ServiceOption extends Named {
  durationMinutes: number;
  priceCents: number;
  professionalIds: string[];
}

export const canChange = ({ writes }: AgendaSetup, professionalId: string | null): boolean =>
  writes.kind === "all" || (writes.kind === "own" && writes.professionalId === professionalId);
