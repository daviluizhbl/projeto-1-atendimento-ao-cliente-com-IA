import type { AgendaSetup } from "./setup";

/** Quem vê a agenda de todos pode estar olhando a de outra pessoa ao marcar ou bloquear. */
export const OwnAgendaNote = ({ setup: { writes } }: { setup: AgendaSetup }) =>
  writes.kind === "own" && <p className="text-muted-foreground">Na sua agenda.</p>;
