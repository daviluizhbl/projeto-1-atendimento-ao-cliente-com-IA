import { describe, expect, it } from "vitest";
import { promptContext } from "../../../../tests/support/ai";
import { fakeProvider } from "./fake-provider";
import { interpretationSchema } from "./output";
import type { PromptContext } from "./prompts";

async function interpret(text: string, currentGoal: PromptContext["current_goal"] = null) {
  const context = promptContext({ messages: [text], current_goal: currentGoal });
  const request = { model: "fake", system: "", context };
  const answer = await fakeProvider.interpret(request, AbortSignal.timeout(1_000));
  return interpretationSchema.parse(JSON.parse(answer.text ?? ""));
}

describe("IA simulada", () => {
  it("lê serviço, profissional, dia e hora de uma frase", async () => {
    expect(
      await interpret("Quero marcar corte e barba com o Rafael na quinta às 15h"),
    ).toMatchObject({
      intent: "book",
      confidence: 0.95,
      entities: {
        service_name: "Corte + barba",
        professional_name: "Rafael Costa",
        date: "2027-03-04",
        time: "15:00",
      },
    });
  });

  it.each([
    ["preciso desmarcar", "cancel"],
    ["dá para mudar meu horário?", "reschedule"],
    ["quanto custa o corte?", "ask_price"],
    ["vocês têm vaga amanhã?", "ask_availability"],
    ["onde fica?", "ask_info"],
    ["quero falar com um atendente", "human_handoff"],
  ])("%s", async (text, intent) => {
    expect(await interpret(text)).toMatchObject({ intent, needs_human: false });
  });

  it.each([
    ["fui cobrado duas vezes", "billing"],
    ["quero fazer uma reclamação", "complaint"],
  ])("%s é com uma pessoa", async (text, intent) => {
    expect(await interpret(text)).toMatchObject({ intent, needs_human: true, priority: "alta" });
  });

  it("um dado solto continua o que o cliente já fazia", async () => {
    expect(await interpret("sexta às 10h", "reschedule")).toMatchObject({ intent: "reschedule" });
    expect(await interpret("tanto faz", "book")).toMatchObject({
      entities: { professional_name: "qualquer" },
    });
  });

  it("o que não entende, diz que não entendeu", async () => {
    expect(await interpret("blá blá")).toMatchObject({ intent: "other", confidence: 0.7 });
  });
});
