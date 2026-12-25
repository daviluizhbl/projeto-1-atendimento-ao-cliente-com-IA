import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { interpretation } from "../../../../tests/support/ai";
import { interpretationSchema } from "./output";
import { PROMPTS } from "./prompts";

const accepts = (output: unknown) => interpretationSchema.safeParse(output).success;

describe("contrato da saída da IA", () => {
  it("aceita o exemplo da documentação", () => {
    const [, example] =
      /```json\n(.+?)```/s.exec(readFileSync("docs/ARCHITECTURE.md", "utf8")) ?? [];
    expect(interpretationSchema.parse(JSON.parse(example ?? ""))).toEqual(interpretation());
  });

  it.each<[string, unknown]>([
    ["campo a mais", { ...interpretation(), appointment_id: "123" }],
    ["campo a menos", { ...interpretation(), draft_reply: undefined }],
    ["entidade a mais", { ...interpretation(), entities: { ...interpretation().entities, x: 1 } }],
    ["intenção inventada", { ...interpretation(), intent: "delete_all" }],
    ["categoria fora do banco", { ...interpretation(), category: "vendas" }],
    ["prioridade fora do banco", { ...interpretation(), priority: "urgente" }],
    ["confiança em texto", { ...interpretation(), confidence: "0.9" }],
    ["confiança acima de 1", interpretation({ confidence: 92 })],
    ["dia por extenso", interpretation({ entities: { date: "sábado" } })],
    ["dia que não existe", interpretation({ entities: { date: "2027-02-30" } })],
    ["hora em outro formato", interpretation({ entities: { time: "15h" } })],
    ["hora que não existe", interpretation({ entities: { time: "25:00" } })],
    ["nome sem fim", interpretation({ entities: { service_name: "a".repeat(201) } })],
    ["rascunho vazio", interpretation({ draft_reply: "" })],
    ["rascunho sem fim", interpretation({ draft_reply: "a".repeat(2_001) })],
    ["nulo no lugar do objeto", null],
    ["lista no lugar do objeto", [interpretation()]],
  ])("recusa %s", (_name, output) => {
    expect(accepts(output)).toBe(false);
  });
});

it.each(Object.entries(PROMPTS))("o prompt %s explica todos os campos e valores", (_, prompt) => {
  const { shape } = interpretationSchema;
  const terms = [
    ...Object.keys(shape),
    ...Object.keys(shape.entities.shape),
    ...shape.intent.options,
    ...shape.category.options,
    ...shape.priority.options,
  ];
  expect(terms.filter((term) => !prompt.includes(term))).toEqual([]);
});
