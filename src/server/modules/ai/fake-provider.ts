import { findByName, plain } from "@/lib/plain-text";
import { findWhen } from "@/lib/when";
import type { Interpretation } from "./output";
import type { AiProvider } from "./provider";

type Meaning = Pick<Interpretation, "intent" | "category" | "priority" | "needs_human">;

const meaning = (
  intent: Meaning["intent"],
  category: Meaning["category"],
  needsHuman = false,
): Meaning => ({
  intent,
  category,
  priority: needsHuman ? "alta" : "media",
  needs_human: needsHuman,
});

/** Vale a primeira que casar: "desmarcar" vem antes de "marcar". */
const RULES: [RegExp, Meaning][] = [
  [/reclam|pessimo|horrivel/, meaning("complaint", "reclamacoes", true)],
  [/cobran|cobrad|estorno|reembolso|nota fiscal/, meaning("billing", "financeiro", true)],
  [/atendente|humano|falar com alguem/, meaning("human_handoff", "suporte")],
  [/remarcar|mudar|trocar|adiar/, meaning("reschedule", "agendamento")],
  [/cancelar|desmarcar/, meaning("cancel", "cancelamentos")],
  [/quanto|preco|valor/, meaning("ask_price", "agendamento")],
  [/onde|endereco|abre|fecha|funciona/, meaning("ask_info", "suporte")],
  [/marcar|agendar|reservar|quero|queria/, meaning("book", "agendamento")],
  [/horario|vaga|livre/, meaning("ask_availability", "agendamento")],
];

/**
 * Regras simples no lugar da IA, para desenvolver, demonstrar e testar sem chave nenhuma. Não
 * serve para clientes de verdade: não entende o que não estiver na lista acima.
 */
export const fakeProvider: AiProvider = {
  name: "fake",

  async interpret({ context }) {
    const { now, services, current_goal: currentGoal, messages } = context;
    const text = messages.join(" ");
    const { date, time, rest } = findWhen(text, now.date);
    const team = [...new Set(services.flatMap(({ professionals }) => professionals))];
    const service = findByName(services, rest);
    // No meio de uma frase, só o primeiro nome: ninguém escreve "com o Rafael Costa".
    const professional = findByName(
      team.map((fullName) => ({ name: fullName.split(" ")[0] ?? fullName, fullName })),
      rest,
    );
    const found = RULES.find(([pattern]) => pattern.test(plain(text)))?.[1];
    const saidSomething = Boolean(date ?? time ?? service ?? professional);
    const known = found ?? (saidSomething && meaning(currentGoal ?? "book", "agendamento"));

    const entities: Interpretation["entities"] = {
      service_name: service?.name ?? null,
      professional_name: /tanto faz|qualquer/.test(plain(text))
        ? "qualquer"
        : (professional?.fullName ?? null),
      date: date ?? null,
      time: time ?? null,
      client_name: null,
    };
    const interpretation: Interpretation = {
      ...(known || meaning("other", "suporte")),
      confidence: known ? 0.95 : 0.7,
      entities,
      missing_fields: (["service_name", "date", "time"] as const).filter(
        (field) => entities[field] === null,
      ),
      draft_reply: "Olá! Recebemos a sua mensagem e já vamos responder.",
    };
    const answer = JSON.stringify(interpretation);
    return { text: answer, stopReason: null, inputTokens: 0, outputTokens: 0 };
  },
};
