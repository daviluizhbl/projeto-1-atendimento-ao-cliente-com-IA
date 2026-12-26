import { describe, expect, it } from "vitest";
import { plain } from "@/lib/plain-text";
import { interpretationSchema, type Interpretation } from "@/server/modules/ai/output";
import { isAnyone } from "@/server/modules/conversations/keywords";
import { BUSINESSES } from "./businesses";
import { DATASET } from "./dataset";
import { listOf, TAGS, textOf, type EntityName, type Example } from "./example";
import { ENTITIES, score } from "./score";

/** Quem responde exatamente o que o rótulo diz. */
function idealAnswer({ expected }: Example): Interpretation {
  const first = (name: EntityName) => listOf<string | null>(expected.entities?.[name] ?? null)[0];
  return interpretationSchema.parse({
    intent: listOf(expected.intent)[0],
    category: listOf(expected.category)[0],
    priority: "media",
    confidence: 0.95,
    entities: Object.fromEntries(ENTITIES.map((name) => [name, first(name)])),
    missing_fields: [],
    needs_human: expected.handoff === true,
    draft_reply: "Olá! Recebemos a sua mensagem e já vamos responder.",
  });
}

describe("o conjunto de mensagens", () => {
  it("tem mais de cem, sem repetir", () => {
    expect(DATASET.length).toBeGreaterThanOrEqual(100);
    expect(new Set(DATASET.map(({ id }) => id)).size).toBe(DATASET.length);
    const conversations = DATASET.map(({ business, history, says }) =>
      JSON.stringify([business, history, says]),
    );
    expect(new Set(conversations).size).toBe(DATASET.length);
  });

  it("cobre todos os tipos de mensagem e os três negócios", () => {
    const count = (matches: (example: Example) => boolean) => DATASET.filter(matches).length;
    for (const tag of TAGS) {
      expect([tag, count(({ tags }) => tags.includes(tag))]).toEqual([tag, expect.any(Number)]);
      expect(count(({ tags }) => tags.includes(tag))).toBeGreaterThanOrEqual(8);
    }
    for (const business of Object.keys(BUSINESSES)) {
      expect(count((example) => example.business === business)).toBeGreaterThanOrEqual(30);
    }
  });

  it("não tem telefone, e-mail nem link", () => {
    const written = DATASET.flatMap((example) => [
      textOf(example),
      ...(example.history ?? []).map(({ text }) => text),
    ]).join("\n");
    expect(written).not.toMatch(/\d{4}[-\s]?\d{4}|@|https?:|www\./);
  });

  it.each(DATASET.map((example) => [example.id, example] as const))(
    "%s: quem responde o que o rótulo diz tira nota cheia",
    (_, example) => {
      expect(score(example, idealAnswer(example), "")).toMatchObject({
        intent: true,
        category: true,
        entities: true,
        handoff: example.expected.handoff === "tanto_faz" ? null : true,
        critical: [],
      });
    },
  );

  it("cita profissional que existe, e só foge do cadastro no serviço que o negócio não tem", () => {
    const strangers = DATASET.flatMap(({ id, business, expected }) => {
      const { services } = BUSINESSES[business];
      const names = new Set(
        [
          ...services.map(({ name }) => name),
          ...services.flatMap(({ professionals }) => professionals.map(({ name }) => name)),
        ].map(plain),
      );
      const { service_name: service = null, professional_name: professional = null } =
        expected.entities ?? {};
      return [...listOf(service), ...listOf(professional)].flatMap((name) =>
        name === null || names.has(plain(name)) || isAnyone(name) ? [] : [[id, name]],
      );
    });
    expect(strangers).toEqual([
      ["marcar-16", "luzes"],
      ["saude-08", "progressiva"],
    ]);
  });
});
