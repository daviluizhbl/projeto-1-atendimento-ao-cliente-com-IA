// O WhatsApp de mentira. Leva o que as pessoas escrevem até o webhook do AgendaIA, e o que ele manda
// até a tela delas, com as demoras e os tropeços de uma rede de verdade.

import {
  DeliveryError,
  type MessageContent,
  type MessagingProvider,
  type OutboundMessage,
} from "@/server/modules/messaging/provider";
import { wordingOf } from "@/server/modules/messaging/wording";
import type { Random } from "../../comum/sorteio.ts";
import type { Record as Log } from "./record.ts";
import { chance, wait } from "./streams.ts";
import { DAY, MINUTE, SECOND, type Timeline } from "./timeline.ts";

/** O que pode dar errado, em chances de 0 a 1. */
export interface Faults {
  /** O mesmo aviso chega duas vezes ao webhook. */
  repeated: number;
  /** O aviso passa minutos no caminho. */
  late: number;
  /** A Meta recusa agora, e aceitaria daqui a pouco. */
  refused: number;
  /** A mensagem sai, mas a resposta da Meta não volta a tempo. */
  unanswered: number;
  /** O worker morre logo depois de mandar, ou de gravar a resposta. */
  crash: number;
  /** O celular da pessoa fica sem sinal por alguns minutos. */
  offline: number;
}

export const CALM: Faults = {
  repeated: 0,
  late: 0,
  refused: 0,
  unanswered: 0,
  crash: 0,
  offline: 0,
};
export const ROUGH: Faults = {
  repeated: 0.03,
  late: 0.01,
  refused: 0.02,
  unanswered: 0.01,
  crash: 0.01,
  offline: 0.03,
};

/** Um celular, do ponto de vista da Meta. */
export interface Phone {
  /** Só números, com o código do país. */
  readonly digits: string;
  /** Como a Meta escreve o mesmo número: muitos celulares do Brasil chegam sem o nono dígito. */
  readonly metaDigits: string;
  /** Quem usa nome de usuário chega com este ID, e às vezes só com ele. */
  readonly userId: string | null;
  readonly name: string;
  readonly hasWhatsapp: boolean;
  offlineUntil: number;
  show: (message: Shown) => void;
}

export interface Shown {
  /** O ID que a Meta deu à mensagem. */
  id: string;
  kind: MessageContent["kind"];
  text: string;
  sentAt: number;
}

/** Uma saída, como a Meta a viu. */
export interface Sent extends Shown {
  key: string;
  to: Phone;
  content: MessageContent;
  /** Saiu, mas uma falha injetada impediu o AgendaIA de saber: mandar de novo se explica. */
  wasInterrupted: boolean;
}

export interface Written {
  text: string;
  /** O ID da mensagem citada. */
  quoting?: string;
  /** Áudio, figurinha: a Meta manda o tipo, sem texto. */
  media?: "audio" | "sticker";
}

interface Setup {
  timeline: Timeline;
  random: Random;
  faults: Faults;
  log: Log;
  /** O número do negócio. */
  number: string;
  /** Entrega um aviso ao webhook. */
  hook: (body: Uint8Array) => Promise<void>;
}

const WINDOW = DAY;
const encoder = new TextEncoder();
const inSeconds = (at: number): string => String(Math.floor(at / SECOND));

export class Network {
  readonly sent: Sent[] = [];
  readonly #phones: Phone[] = [];
  readonly #setup: Setup;
  /** Quando cada pessoa escreveu pela última vez: a Meta só aceita texto livre por 24 h. */
  readonly #lastWritten = new Map<Phone, number>();
  readonly #onTheWay = new Map<Phone, number>();
  /** A última que saiu de cada celular e a última que chegou: em uma conversa, ninguém ultrapassa. */
  readonly #lastOut = new Map<Phone, number>();
  readonly #lastIn = new Map<Phone, number>();
  /** Quando chegou ao webhook a última mensagem de cada pessoa que atrasou no caminho. */
  readonly #lateUntil = new Map<Phone, number>();
  #ids = 0;

  readonly provider: MessagingProvider = {
    name: "fake",
    send: (message) => this.#send(message),
  };

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  /** O worker morreu logo depois de mandar isto. */
  interrupt(key: string): void {
    for (const sent of this.sent) if (sent.key === key) sent.wasInterrupted = true;
  }

  add(phone: Phone): void {
    this.#phones.push(phone);
  }

  /** Quantas mensagens ainda estão entre esta pessoa e o negócio. */
  onTheWayOf = (phone: Phone): number => this.#onTheWay.get(phone) ?? 0;

  /** Se o robô respondeu, naquela hora, a uma mensagem dela que chegou atrasada e fora de ordem. */
  wasScrambled(phone: Phone, at: number): boolean {
    const until = this.#lateUntil.get(phone);
    return until !== undefined && at < until + 5 * MINUTE;
  }

  /** A pessoa aperta "enviar". Devolve o ID da mensagem. */
  post(phone: Phone, { text, quoting, media }: Written): string {
    const { timeline, random } = this.#setup;
    const id = `wamid.dela.${(this.#ids += 1)}`;
    this.#move(phone, 1);
    // Sem sinal, o aparelho segura a mensagem, e a hora dela é a de quando sai.
    const leavesAt = this.#inLine(this.#lastOut, phone, wait(random, 100, 600));
    timeline.at(leavesAt, "mensagem sai do celular", () => {
      this.#lastWritten.set(phone, timeline.now);
      const { metaDigits, userId, name } = phone;
      // Com nome de usuário, o telefone nem sempre vem.
      const from = userId && chance(random, 0.8) ? undefined : metaDigits;
      const contact = { profile: { name }, wa_id: from, user_id: userId ?? undefined };
      const message = {
        from,
        from_user_id: userId ?? undefined,
        id,
        timestamp: inSeconds(timeline.now),
        ...(quoting && { context: { id: quoting } }),
        ...(media
          ? { type: media, [media]: { id: "arquivo" } }
          : { type: "text", text: { body: text } }),
      };
      this.#notify({ contacts: [contact], messages: [message] }, phone);
    });
    return id;
  }

  /** A pessoa abriu a conversa: a Meta conta que ela leu. */
  read(phone: Phone, messages: readonly Shown[]): void {
    const last = messages.at(-1);
    const sent = last && this.sent.find(({ id }) => id === last.id);
    if (sent && phone.hasWhatsapp) this.#report(sent, "read", wait(this.#setup.random, 300, 3_000));
  }

  async #send({
    to,
    idempotencyKey: key,
    content,
  }: OutboundMessage): Promise<{ externalId: string }> {
    const { timeline, random, faults, log } = this.#setup;
    const phone = this.#phones.find(
      ({ digits, userId }) =>
        `+${digits}` === to.phone || (userId !== null && userId === to.whatsappUserId),
    );
    if (!phone) throw new Error("O AgendaIA mandou mensagem a quem não existe no simulador.");
    await Promise.resolve();
    if (!phone.hasWhatsapp) {
      log.count("envio a quem não tem WhatsApp");
      throw new DeliveryError("meta_131026", "unreachable");
    }
    const silence = timeline.now - (this.#lastWritten.get(phone) ?? -Infinity);
    if (content.kind === "text" && silence > WINDOW) {
      log.count("texto recusado fora das 24 horas");
      throw new DeliveryError("meta_131047", "refused");
    }
    if (chance(random, faults.refused)) {
      log.count("falha: a Meta recusou por um instante");
      throw new DeliveryError("meta_131016", "temporary");
    }

    const id = `wamid.nossa.${(this.#ids += 1)}`;
    const sent: Sent = {
      id,
      key,
      to: phone,
      kind: content.kind,
      content,
      text: textOf(content),
      sentAt: timeline.now,
      wasInterrupted: false,
    };
    this.sent.push(sent);
    this.#deliver(sent);
    if (chance(random, faults.unanswered)) {
      log.count("falha: saiu, mas a Meta não respondeu a tempo");
      sent.wasInterrupted = true;
      throw new DOMException("A Meta não respondeu.", "TimeoutError");
    }
    return { externalId: id };
  }

  #deliver(sent: Sent): void {
    const { timeline, random } = this.#setup;
    const { to: phone } = sent;
    this.#move(phone, 1);
    this.#report(sent, "sent", wait(random, 200, 2_000));
    const arrivesAt = this.#inLine(this.#lastIn, phone, wait(random, 300, 2_000));
    timeline.at(arrivesAt, "mensagem chega ao celular", () => {
      this.#move(phone, -1);
      this.#report(sent, "delivered", wait(random, 200, 2_000));
      phone.show(sent);
    });
  }

  #report({ id, key }: Sent, status: "sent" | "delivered" | "read", delay: number): void {
    const { timeline } = this.#setup;
    timeline.after(delay, "situação da mensagem", () => {
      const update = {
        id,
        status,
        timestamp: inSeconds(timeline.now),
        biz_opaque_callback_data: key,
      };
      this.#notify({ statuses: [update] });
    });
  }

  /** Manda o aviso ao webhook, com os tropeços do caminho. `from`: quem escreveu a mensagem. */
  #notify(value: object, from?: Phone): void {
    const { timeline, random, faults, log, number, hook } = this.#setup;
    const body = encoder.encode(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: "conta",
            changes: [
              {
                field: "messages",
                value: {
                  messaging_product: "whatsapp",
                  metadata: { display_phone_number: "551130000000", phone_number_id: number },
                  ...value,
                },
              },
            ],
          },
        ],
      }),
    );
    const isLate = chance(random, faults.late);
    if (isLate) log.count("falha: aviso da Meta atrasou minutos");
    const delay = isLate ? wait(random, MINUTE, 20 * MINUTE) : wait(random, 80, 700);
    if (from && isLate) this.#lateUntil.set(from, timeline.now + delay);
    timeline.after(delay, "aviso da Meta", async () => {
      await hook(body);
      if (from) this.#move(from, -1);
    });
    if (!chance(random, faults.repeated)) return;
    log.count("falha: aviso da Meta chegou duas vezes");
    timeline.after(wait(random, 50, 10 * MINUTE), "aviso repetido da Meta", () => hook(body));
  }

  /** Daqui a `delay`, quando houver sinal, e nunca antes da anterior. */
  #inLine(last: Map<Phone, number>, phone: Phone, delay: number): number {
    const { timeline } = this.#setup;
    const ready = Math.max(timeline.now, phone.offlineUntil) + delay;
    const at = Math.max(ready, (last.get(phone) ?? 0) + 50);
    last.set(phone, at);
    return at;
  }

  #move(phone: Phone, by: 1 | -1): void {
    this.#onTheWay.set(phone, this.onTheWayOf(phone) + by);
  }
}

function textOf(content: MessageContent): string {
  if (content.kind === "text") return content.text;
  if (content.kind === "verification_code") return `Seu código é ${content.code}.`;
  return wordingOf(content).text;
}
