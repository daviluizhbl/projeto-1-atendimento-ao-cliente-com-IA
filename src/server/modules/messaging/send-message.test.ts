import { setImmediate as nextTurn } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  isTimeout,
  MessagingUnavailableError,
  sendMessage,
  type Draft,
  type ProviderFor,
} from "./send-message";

const DRAFT: Draft = {
  channelId: "canal",
  provider: "fake",
  from: "numero-do-negocio",
  to: { phone: "+5511900000001", whatsappUserId: null },
  content: { kind: "verification_code", businessName: "Negócio de teste", code: "123456" },
};

let clock: AbortController;
const timeIsUp = () => clock.abort(new DOMException("tempo esgotado", "TimeoutError"));

beforeEach(() => {
  clock = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
});
afterEach(() => vi.restoreAllMocks());

const failureOf = (resolveProvider: ProviderFor) =>
  sendMessage(DRAFT, "chave", resolveProvider).then(
    () => null,
    (error: unknown) => error,
  );

it("desiste no prazo mesmo de um provedor que não desiste", async () => {
  const failure = failureOf(() => ({ name: "fake", send: () => new Promise(() => {}) }));
  expect(AbortSignal.timeout).toHaveBeenCalledWith(10_000);
  timeIsUp();
  expect(isTimeout(await failure)).toBe(true);
});

it("provedor que falha na hora não deixa erro solto, que derrubaria o worker", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const failure = await failureOf(() => {
    throw new MessagingUnavailableError();
  });
  expect(failure).toBeInstanceOf(MessagingUnavailableError);
  timeIsUp();
  await nextTurn();
  process.off("unhandledRejection", unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
