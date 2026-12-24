import { describe, expect, it } from "vitest";
import { currentRequestContext, runInRequestContext } from "./request-context";
import { singleton } from "./singleton";

describe("singleton", () => {
  it("cria uma vez só", () => {
    const first = singleton("teste:unico", () => ({}));
    expect(singleton("teste:unico", () => ({}))).toBe(first);
  });

  it("não prende a instância à requisição que a criou", async () => {
    // É o que acontece com o Redis: a reconexão roda bem depois da requisição que o abriu.
    const later = runInRequestContext({ correlationId: "requisicao-1" }, () =>
      singleton("teste:segundo-plano", () => Promise.resolve().then(currentRequestContext)),
    );
    expect(await later).toBeUndefined();
  });
});
