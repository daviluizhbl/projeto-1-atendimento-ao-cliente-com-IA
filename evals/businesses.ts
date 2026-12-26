import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";
import type { Limits } from "@/server/modules/conversations/understand";

// Três negócios inventados, de ramos diferentes: nada no produto é só de barbearia. Nenhum
// nome daqui é de alguém.

/** Segunda-feira, 1º de março de 2027, 09:00 em São Paulo. Toda data dos rótulos conta daqui. */
export const NOW = new Date("2027-03-01T12:00:00Z");
export const TODAY = "2027-03-01";

/** O que vale em um negócio que não mexeu nas configurações do robô. */
export const ASSISTANT = { assistantName: "Assistente", tone: "cordial e objetivo" };
export const LIMITS: Limits = {
  executeConfidence: 0.85,
  clarifyConfidence: 0.6,
  automatedCategories: ["agendamento", "cancelamentos", "suporte"],
};

type Services = PublicCatalog["services"];

/** ID fixo, para o relatório sair igual a cada vez. */
const idOf = (group: number, index: number): string =>
  `00000000-0000-4000-8000-${String(group * 100 + index).padStart(12, "0")}`;

const catalog = (
  group: number,
  name: string,
  services: [name: string, minutes: number, priceCents: number, team: string[]][],
): PublicCatalog => {
  const team = [...new Set(services.flatMap(([, , , names]) => names))];
  return {
    business: {
      name,
      phone: null,
      address: "Rua das Flores, 100",
      paymentMethods: "Pix, cartão e dinheiro",
      timezone: "America/Sao_Paulo",
      cancelMinNoticeMinutes: 120,
      rescheduleMinNoticeMinutes: 120,
    },
    services: services.map(
      ([serviceName, durationMinutes, priceCents, names], index): Services[number] => ({
        id: idOf(group, index),
        name: serviceName,
        description: null,
        durationMinutes,
        priceCents,
        maxAdvanceDays: 60,
        professionals: names.map((professional) => ({
          id: idOf(group, 50 + team.indexOf(professional)),
          name: professional,
        })),
      }),
    ),
  };
};

const BARBERS = ["Diego Martins", "Rafael Costa"];
const DENTISTS = ["Dr. Marcos Vieira", "Dra. Helena Prado"];

export const BUSINESSES = {
  barbearia: catalog(1, "Barbearia do Largo", [
    ["Barba", 30, 40_00, BARBERS],
    ["Corte", 30, 50_00, BARBERS],
    ["Corte + barba", 60, 80_00, BARBERS],
    ["Sobrancelha", 15, 20_00, ["Rafael Costa"]],
  ]),
  clinica: catalog(2, "Clínica Sorriso Claro", [
    ["Avaliação", 30, 120_00, DENTISTS],
    ["Clareamento", 90, 900_00, ["Dra. Helena Prado"]],
    ["Extração", 60, 350_00, ["Dr. Marcos Vieira"]],
    ["Limpeza", 45, 180_00, DENTISTS],
  ]),
  salao: catalog(3, "Studio Bela Vista", [
    ["Coloração", 120, 240_00, ["Patrícia Nunes"]],
    ["Corte feminino", 60, 110_00, ["Júlia Ramos", "Patrícia Nunes"]],
    ["Escova", 45, 70_00, ["Júlia Ramos", "Patrícia Nunes"]],
    ["Manicure", 45, 45_00, ["Camila Souza"]],
    ["Manicure e pedicure", 90, 85_00, ["Camila Souza"]],
  ]),
} as const satisfies Record<string, PublicCatalog>;

export type BusinessKey = keyof typeof BUSINESSES;
