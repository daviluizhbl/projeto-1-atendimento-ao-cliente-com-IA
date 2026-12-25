import { describe, expect, it } from "vitest";
import { phoneSchema } from "./phone";

describe("phoneSchema", () => {
  it.each([
    ["(11) 98765-4321", "+5511987654321"],
    ["11987654321", "+5511987654321"],
    ["11 3456.7890", "+551134567890"],
    ["+55 11 98765-4321", "+5511987654321"],
    ["+1 (415) 555-2671", "+14155552671"],
    // Sem o nono dígito, como o WhatsApp manda muitos celulares.
    ["+551187654321", "+5511987654321"],
    ["11 8765-4321", "+5511987654321"],
  ])("%s vira %s", (typed, stored) => {
    expect(phoneSchema.parse(typed)).toBe(stored);
  });

  it.each(["", "98765-4321", "011987654321", "telefone", "+0511987654321", "+55119876543210000"])(
    "recusa %j",
    (typed) => {
      expect(phoneSchema.safeParse(typed).success).toBe(false);
    },
  );
});
