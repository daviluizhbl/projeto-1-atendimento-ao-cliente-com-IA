import type { Interpretation } from "@/server/modules/ai/output";
import type { PromptContext } from "@/server/modules/ai/prompts";

/** Uma saída válida da IA: a do exemplo em docs/ARCHITECTURE.md. */
export const interpretation = (
  overrides: Partial<Omit<Interpretation, "entities">> & {
    entities?: Partial<Interpretation["entities"]>;
  } = {},
): Interpretation => ({
  intent: "book",
  category: "agendamento",
  priority: "media",
  confidence: 0.92,
  missing_fields: ["professional_name"],
  needs_human: false,
  draft_reply:
    "Claro! Para sábado, 26/12 às 15h, você prefere algum profissional específico ou pode ser o primeiro disponível?",
  ...overrides,
  entities: {
    service_name: "corte + barba",
    professional_name: null,
    date: "2026-12-26",
    time: "15:00",
    client_name: null,
    ...overrides.entities,
  },
});

export const promptContext = (overrides: Partial<PromptContext> = {}): PromptContext => ({
  now: { date: "2027-03-01", weekday: "segunda-feira", time: "09:00" },
  upcoming_days: { "2027-03-02": "terça-feira" },
  business: { name: "Barbearia do Largo", assistant_name: "Lara", tone: "cordial" },
  services: [
    {
      name: "Corte",
      description: null,
      duration_minutes: 30,
      price: "R$ 50,00",
      professionals: ["Rafael Costa", "Diego Martins"],
    },
    {
      name: "Corte + barba",
      description: null,
      duration_minutes: 60,
      price: "R$ 70,00",
      professionals: ["Rafael Costa"],
    },
  ],
  current_goal: null,
  history: [],
  messages: ["Oi"],
  ...overrides,
});
