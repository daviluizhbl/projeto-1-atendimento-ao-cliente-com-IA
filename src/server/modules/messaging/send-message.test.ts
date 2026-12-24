import { afterEach, expect, it, vi } from "vitest";
import type { MessagingProvider } from "./provider";
import { isTimeout, sendMessage, type Draft } from "./send-message";

afterEach(() => vi.restoreAllMocks());

const DRAFT: Draft = {
  provider: "fake",
  to: { phone: "+5511900000001", whatsappUserId: null },
  content: { kind: "verification_code", businessName: "Negócio de teste", code: "123456" },
};

it("desiste no prazo mesmo de um provedor que não desiste", async () => {
  const clock = new AbortController();
  const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
  const stuck: MessagingProvider = { name: "fake", send: () => new Promise(() => {}) };
  const sending = sendMessage(DRAFT, "chave", () => stuck).catch((error: unknown) => error);

  expect(limit).toHaveBeenCalledWith(10_000);
  clock.abort(new DOMException("tempo esgotado", "TimeoutError"));
  expect(isTimeout(await sending)).toBe(true);
});
