import { describe, expect, it } from "vitest";
import { ANYONE, BLANK, draftSchema, readDraft, type Draft } from "./draft";
import type { PublicService } from "./setup";

const service = (id: string, team: string[]): PublicService => ({
  ...{ id, name: id, description: null, durationMinutes: 30, priceCents: 5_000 },
  maxAdvanceDays: 60,
  professionals: team.map((name) => ({ id: name, name })),
});
const CUT = service("corte", ["rita", "nina", "téo"]);
const BEARD = service("barba", ["rita", "nina"]);

const opening = { startsAt: new Date("2027-03-04T13:00:00Z"), professionalIds: ["rita", "nina"] };
const chosen: Draft = { serviceId: "corte", professionalId: "rita", opening };

/** Em que pergunta a pessoa está, com quem, e o que a página diz a ela. */
const read = (draft: Draft, services = [CUT, BEARD], isPhoneConfirmed = false) => {
  const { step, host, notice } = readDraft(draft, services, isPhoneConfirmed);
  return { step, host: host?.id, notice };
};

describe("a pergunta que falta responder", () => {
  it("uma por vez, na ordem", () => {
    const steps = [
      BLANK,
      { ...BLANK, serviceId: "corte" },
      { ...chosen, opening: null },
      chosen,
    ].map((draft) => read(draft).step);
    expect(steps).toEqual(["service", "host", "when", "phone"]);
    expect(read(chosen, [CUT], true).step).toBe("confirm");
  });

  it("com uma opção só, não pergunta", () => {
    const only = [service("corte", ["rita"])];
    expect(read(BLANK, only)).toEqual({ step: "when", host: "rita", notice: undefined });
  });

  it("'tanto faz' é resposta, e o resumo já diz quem é", () => {
    const anyone = { ...chosen, professionalId: ANYONE };
    expect(read({ ...anyone, opening: null }).step).toBe("when");
    expect(read(anyone)).toEqual({ step: "phone", host: "rita", notice: undefined });
  });

  it("depois de marcado, mostra o que foi marcado, mesmo que o cadastro mude", () => {
    const { startsAt } = opening;
    const [name] = ["corte"];
    const done = { startsAt, priceCents: 5_000, service: { name }, professional: { name: "rita" } };
    expect(read({ ...chosen, done }, []).step).toBe("done");
  });
});

describe("o cadastro muda enquanto a pessoa escolhe", () => {
  it("o serviço sai: pergunta de novo, e não o troca pelo que sobrou", () => {
    expect(read(chosen, [BEARD])).toMatchObject({
      step: "service",
      notice: "O serviço que você escolheu não está mais disponível. Escolha outro.",
    });
  });

  it("quem ia atender sai: pergunta de novo, e não o troca por quem sobrou", () => {
    expect(read(chosen, [service("corte", ["nina"])])).toMatchObject({
      step: "host",
      host: undefined,
      notice: "Quem você escolheu não faz mais este serviço. Escolha outra pessoa.",
    });
  });

  it("em 'tanto faz', passa para o próximo que estava livre naquela hora", () => {
    const anyone = { ...chosen, professionalId: ANYONE };
    expect(read(anyone, [service("corte", ["téo", "nina"])])).toMatchObject({
      step: "phone",
      host: "nina",
    });
    expect(read(anyone, [service("corte", ["téo"])])).toMatchObject({
      step: "when",
      notice: "Este horário não está mais disponível. Escolha outro.",
    });
  });

  it("o recado do servidor aparece só na pergunta a que ele responde", () => {
    const taken = { ...chosen, opening: null, notice: { on: "when" as const, text: "Ocupado." } };
    expect(read(taken).notice).toBe("Ocupado.");
    expect(read({ ...taken, opening }).notice).toBeUndefined();
  });
});

it("as escolhas voltam iguais depois de guardadas na aba", () => {
  const kept = {
    ...chosen,
    date: "2027-03-04",
    notice: { on: "phone" as const, text: "De novo." },
  };
  expect(draftSchema.parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
});
