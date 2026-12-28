import { FILLERS, plain } from "@/lib/plain-text";
import { fakeProvider } from "@/server/modules/ai/fake-provider";
import type { Interpretation } from "@/server/modules/ai/output";
import type { AiProvider } from "@/server/modules/ai/provider";
import { exactDate, exactTime, readWhen } from "../../quando/src/index.ts";

/** O que a equipe poderia responder. No produto, quem escreve o rascunho é a IA. */
const DRAFTS: Partial<Record<Interpretation["intent"], string>> = {
  complaint:
    "Sinto muito pelo que aconteceu. Você pode me contar em que dia foi e com quem? Quero resolver isso com você.",
  billing:
    "Vou conferir isso agora com o caixa. Você pode me mandar a data e o valor que apareceram para você?",
};

/** Como se pede cada serviço da barbearia sem dizer o nome dele. Vale o primeiro que casar. */
const NICKNAMES: [RegExp, string][] = [
  [/platina|descolor/, "Platinado"],
  [/sobrancelha/, "Sobrancelha"],
  [/(?=.*(cabelo|corte|cortar))(?=.*barba)/, "Corte + barba"],
  [/(?=.*(cabelo|corte|cortar))(?=.*(filh[oa]|crianca|menin[oa]))/, "Corte infantil"],
  [/barba/, "Barba completa"],
  [/corte|cortar/, "Corte masculino"],
];
const SERVICE_WORDS =
  /^(cabelo|corte|cortar|barba|sobrancelhas?|platina\w*|descolor\w*|filh[oa]|crianca|menin[oa])$/;
const ASKING_WORDS = new Set([
  ...FILLERS,
  ...["fazer", "preciso", "gostaria", "posso", "vim", "meu", "minha", "um", "uma", "com", "e"],
]);

/** Se a frase é só o pedido. "Vocês vendem pomada para cabelo?" fala de cabelo e não é. */
function isOnlyTheRequest(typed: string): boolean {
  const said = typed.split(" ").filter((word) => !ASKING_WORDS.has(word));
  return said.length > 0 && said.every((word) => SERVICE_WORDS.test(word));
}

/** O serviço que a pessoa quis dizer. Se for outro, ela vê antes do "sim". */
function serviceMeant(typed: string, services: readonly { name: string }[]): string | null {
  const name =
    NICKNAMES.find(([pattern]) => pattern.test(typed))?.[1] ??
    (/cabelo/.test(typed) && isOnlyTheRequest(typed) ? "Corte masculino" : null);
  return services.find((service) => service.name === name)?.name ?? null;
}

/**
 * Quem lê o texto livre na demonstração, no lugar do modelo de IA: as regras simples que o
 * produto usa para demonstrar sem chave, com o dia e a hora lidos pela biblioteca Quando.
 */
export const reader: AiProvider = {
  name: "fake",

  async interpret(request, signal) {
    const raw = await fakeProvider.interpret(request, signal);
    const answer = JSON.parse(raw.text ?? "") as Interpretation;
    const { now, messages, services, current_goal: goal } = request.context;
    const text = messages.join(" ");
    const reading = readWhen(text, { now });
    // Com dúvida, melhor perguntar que chutar.
    const isSure = reading.doubts.length === 0;
    const date = isSure ? exactDate(reading) : null;
    const time = isSure ? exactTime(reading) : null;

    const typed = plain(text);
    if (answer.intent === "other" && (date ?? time ?? isOnlyTheRequest(typed))) {
      Object.assign(answer, { intent: goal ?? "book", category: "agendamento", confidence: 0.95 });
    }
    // Só para marcar: quem pergunta o preço do corte precisa ver os três.
    const isBooking = answer.intent === "book" || answer.intent === "ask_availability";
    const service_name =
      answer.entities.service_name ?? (isBooking ? serviceMeant(typed, services) : null);
    answer.entities = { ...answer.entities, service_name, date, time };
    answer.draft_reply = DRAFTS[answer.intent] ?? answer.draft_reply;
    return { ...raw, text: JSON.stringify(answer) };
  },
};
