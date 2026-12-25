import * as z from "zod/mini";
import { instant, opening } from "@/components/api/schemas";
import type { PublicService } from "./setup";

// O que a pessoa já escolheu para marcar, e em que pergunta ela está.

/** "Tanto faz quem atende". Não se confunde com quem ainda não respondeu. */
export const ANYONE = "";

/** O que o servidor devolve depois de marcar. */
export const booked = z.object({
  startsAt: instant,
  priceCents: z.number(),
  service: z.object({ name: z.string() }),
  professional: z.object({ name: z.string() }),
});
export type Booked = z.infer<typeof booked>;

const step = z.enum(["service", "host", "when", "phone", "confirm", "done"]);
export type Step = z.infer<typeof step>;

export const draftSchema = z.object({
  serviceId: z.nullable(z.string()),
  professionalId: z.nullable(z.string()),
  opening: z.nullable(opening),
  /** O último dia escolhido: quem volta a escolher a hora recomeça dele. */
  date: z.optional(z.string()),
  /** Por que a pessoa voltou a uma pergunta que já tinha respondido. */
  notice: z.optional(z.object({ on: step, text: z.string() })),
  done: z.optional(booked),
});
export type Draft = z.infer<typeof draftSchema>;

export const BLANK: Draft = { serviceId: null, professionalId: null, opening: null };

/** O negócio mudou o cadastro enquanto a página estava aberta. */
const GONE: Partial<Record<Step, string>> = {
  service: "O serviço que você escolheu não está mais disponível. Escolha outro.",
  host: "Quem você escolheu não faz mais este serviço. Escolha outra pessoa.",
  when: "Este horário não está mais disponível. Escolha outro.",
};

/**
 * Com uma opção só, a pergunta nem aparece. Mas ela não toma o lugar da que a pessoa escolheu e
 * que saiu do ar: trocar sem dizer seria marcar o que ela não pediu.
 */
const pick = <Option extends { id: string }>(options: Option[], id: string | null) =>
  id === null && options.length === 1 ? options[0] : options.find((option) => option.id === id);

/** As escolhas, conferidas com o que o negócio oferece agora, e a pergunta que falta responder. */
export function readDraft(draft: Draft, services: PublicService[], isPhoneConfirmed: boolean) {
  const service = pick(services, draft.serviceId);
  const team = service?.professionals ?? [];
  const isAnyone = draft.professionalId === ANYONE;
  const chosen = isAnyone ? undefined : pick(team, draft.professionalId);
  const wished = isAnyone ? ANYONE : chosen?.id;
  // Em "tanto faz", o primeiro é quem o servidor escolheria: o resumo já diz o nome.
  const [stillFree] = (draft.opening?.professionalIds ?? []).flatMap(
    (id) => team.find((each) => each.id === id) ?? [],
  );
  const host = isAnyone ? stillFree : chosen;

  const current: Step = draft.done
    ? "done"
    : !service
      ? "service"
      : wished === undefined
        ? "host"
        : !draft.opening || !host
          ? "when"
          : isPhoneConfirmed
            ? "confirm"
            : "phone";
  const isGone = {
    service: draft.serviceId !== null,
    host: draft.professionalId !== null,
    when: draft.opening !== null,
    phone: false,
    confirm: false,
    done: false,
  }[current];
  return {
    service,
    team,
    wished,
    host,
    opening: host ? draft.opening : null,
    step: current,
    notice: isGone ? GONE[current] : draft.notice?.on === current ? draft.notice.text : undefined,
  };
}
