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

/**
 * Quem lê o texto livre na demonstração, no lugar do modelo de IA: as regras simples que o
 * produto usa para demonstrar sem chave, com o dia e a hora lidos pela biblioteca Quando.
 */
export const reader: AiProvider = {
  name: "fake",

  async interpret(request, signal) {
    const raw = await fakeProvider.interpret(request, signal);
    const answer = JSON.parse(raw.text ?? "") as Interpretation;
    const { now, messages, current_goal: goal } = request.context;
    const reading = readWhen(messages.join(" "), { now });
    // Com dúvida, melhor perguntar que chutar.
    const isSure = reading.doubts.length === 0;
    const date = isSure ? exactDate(reading) : null;
    const time = isSure ? exactTime(reading) : null;
    if (answer.intent === "other" && (date ?? time)) {
      Object.assign(answer, { intent: goal ?? "book", category: "agendamento", confidence: 0.95 });
    }
    answer.entities = { ...answer.entities, date, time };
    answer.draft_reply = DRAFTS[answer.intent] ?? answer.draft_reply;
    return { ...raw, text: JSON.stringify(answer) };
  },
};
