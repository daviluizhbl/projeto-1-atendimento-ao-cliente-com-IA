// Um cliente com o celular na mão: lê quando dá, demora para responder, larga a conversa no meio,
// repete o "sim", manda áudio. O que ele decide está em `brain.ts`.

import { between, pick, type Random } from "../../comum/sorteio.ts";
import {
  follow,
  freshMind,
  hear,
  isQuestion,
  open,
  react,
  type Accepted,
  type Goal,
  type Mind,
  type Reaction,
  type Traits,
} from "./brain.ts";
import type { News } from "./beliefs.ts";
import type { Network, Phone, Shown } from "./network.ts";
import { GREETINGS, isYes, noTo, NUDGES, withTypo } from "./phrases.ts";
import { read, type Saying } from "./reading.ts";
import type { Record as Log } from "./record.ts";
import type { Shop } from "./shop.ts";
import { chance, wait } from "./streams.ts";
import { HOUR, MINUTE, SECOND, type Timeline } from "./timeline.ts";

/** O que há em volta dela. */
export interface Surroundings {
  timeline: Timeline;
  network: Network;
  log: Log;
  /** O que a equipe escreveu para o robô responder, e portanto ninguém estranha. */
  knownTexts: ReadonlySet<string>;
  /** Liga para o negócio com o que tem na cabeça. */
  call: (person: Person) => void;
  /** Chance de perder o sinal na hora de escrever. */
  offline: number;
  /** Nada falha no caminho: qualquer demora é do AgendaIA. */
  isCalm: boolean;
  /** Se o negócio costuma estar aberto nessa hora. */
  isOpen: (at: number) => boolean;
  shop: Shop;
}

export interface Identity {
  digits: string;
  metaDigits: string;
  userId: string;
  hidesNumber: boolean;
  name: string;
  hasWhatsapp: boolean;
  traits: Traits;
}

/** O que ela queria e esperava ver antes de ler as mensagens a que responde. */
type Before = Pick<Mind, "goal" | "chosen">;

/** O que está sendo digitado. */
interface Draft {
  /** A que responde. */
  to: Shown[];
  before: Before;
  /** Quantas mensagens faltam mandar. */
  left: number;
  isDropped: boolean;
  /** Chegou outra mensagem enquanto digitava, e ela não viu. */
  isBlind: boolean;
}

/** Um "sim", e se ela o mandou sem ver a última mensagem que tinha chegado. */
export interface Yes {
  accepted: Accepted;
  at: number;
  isBlind: boolean;
}

/** Sem resposta por este tempo, há algo errado do lado de lá. */
const TOO_LONG = 2 * MINUTE;
/** Por quanto tempo o robô lembra do que a pessoa estava fazendo. */
const PATIENCE_OF_ROBOT = 2 * HOUR - 5 * MINUTE;
/** Por quanto tempo um tropeço dela explica o que o robô responde. */
const EXCUSE = 2 * MINUTE;
/** Como começa tudo o que a equipe escreve à mão. */
export const FROM_TEAM = "Oi, aqui é da equipe.";

export class Person implements Phone {
  readonly digits: string;
  readonly metaDigits: string;
  readonly userId: string;
  readonly hidesNumber: boolean;
  readonly name: string;
  readonly hasWhatsapp: boolean;
  readonly traits: Traits;
  readonly mind: Mind = freshMind();
  /** Os "sim" que deu, e que ninguém usou ainda. */
  readonly yeses: Yes[] = [];
  offlineUntil = 0;
  /** Na disputa por um horário: o "sim" ao resumo sai nesta hora, junto com o de todo mundo. */
  confirmsAt = -Infinity;
  /** Alguém da equipe está com a conversa dela aberta: quem responde é essa pessoa, e não o robô. */
  isAttended = false;
  /** Disse "não" logo depois do "sim": se marcarem, vai cancelar. */
  #regrets = false;
  #unread: Shown[] = [];
  #lookAt: number | null = null;
  #draft: Draft | null = null;
  /** Desde quando espera resposta. */
  #waitingSince: number | null = null;
  #lastShown: Shown | null = null;
  /** Quando escreveu com erro, respondeu horas depois ou sem ver que tinha chegado outra coisa. */
  #trippedAt = -Infinity;
  readonly #muting: { at: number; isMuted: boolean }[] = [];
  /** O que fazer com o código que a página mandou. */
  #onCode: ((code: string, key: string) => void) | null = null;
  readonly #around: Surroundings;
  readonly #random: Random;

  constructor(identity: Identity, around: Surroundings, random: Random) {
    this.digits = identity.digits;
    this.metaDigits = identity.metaDigits;
    this.userId = identity.userId;
    this.hidesNumber = identity.hidesNumber;
    this.name = identity.name;
    this.hasWhatsapp = identity.hasWhatsapp;
    this.traits = identity.traits;
    this.#around = around;
    this.#random = random;
  }

  /** Nada no caminho, nada por ler e nada por responder: o que ela acha já deveria ser verdade. */
  get isSettled(): boolean {
    const isWaiting = this.#waitingSince !== null && !this.mind.withTeam;
    const isReading = this.#unread.length > 0 || this.#draft !== null;
    return !isWaiting && !isReading && this.#around.network.onTheWayOf(this) === 0;
  }

  /** Ainda no meio de alguma coisa. */
  get isBusy(): boolean {
    return this.mind.goal !== null || this.mind.withTeam || !this.isSettled;
  }

  /** Quer alguma coisa e pega o celular. Falso se já estava ocupada com outra. */
  want(goal: Goal): boolean {
    if (!this.hasWhatsapp) throw new Error("Quem não tem WhatsApp não escreve por ele.");
    if (this.isBusy) return false;
    this.mind.goal = goal;
    this.#write(open(this.mind, this.#context()), [], this.#before());
    return true;
  }

  /** Prefere telefonar. */
  phoneIn(goal: Goal): boolean {
    if (this.isBusy) return false;
    this.mind.goal = goal;
    this.#around.call(this);
    return true;
  }

  /** Se já tinha pedido para não receber lembretes naquela hora. */
  mutedAt(at: number): boolean {
    return this.#muting.findLast((change) => change.at <= at)?.isMuted ?? false;
  }

  /** Pediu um código na página e está de olho no celular. */
  awaitCode(then: (code: string, key: string) => void): void {
    this.#onCode = then;
  }

  show(message: Shown): void {
    const { timeline, log } = this.#around;
    log.say({ at: timeline.now, who: this.name, voice: voiceOf(message), text: message.text });
    if (message.kind === "verification_code") {
      const [code = ""] = /\d{6}/.exec(message.text) ?? [];
      const act = this.#onCode;
      this.#onCode = null;
      act?.(code, message.key);
      return;
    }
    this.#unread.push(message);
    this.#waitingSince = null;
    // Com a conversa aberta, quase sempre se vê que chegou outra, e se lê antes de mandar.
    if (this.#draft) {
      if (chance(this.#random, 0.85)) this.#dropDraft(this.#draft);
      else {
        this.#trippedAt = timeline.now;
        this.#draft.isBlind = true;
      }
    }
    if (this.#lookAt !== null) return;
    // Às vezes a mensagem chega e só é vista, ou respondida, horas depois.
    const isAway = chance(this.#random, 0.05);
    this.#lookIn(
      isAway
        ? wait(this.#random, 20 * MINUTE, 9 * HOUR)
        : wait(this.#random, 2 * SECOND, 40 * SECOND),
    );
  }

  #lookIn(delay: number): void {
    const { timeline } = this.#around;
    this.#lookAt = timeline.now + delay;
    timeline.after(delay, "olha o celular", () => this.#look());
  }

  /** Alguém do negócio falou com ela, por telefone ou no balcão, ou ela viu na página. */
  hear(news: News): void {
    hear(this.mind, news, this.#around.timeline.now);
    const before = this.#draft?.before;
    if (before) before.goal = follow(before.goal, news);
  }

  /** O assunto foi resolvido por uma pessoa. */
  settle(): void {
    this.mind.goal = null;
    this.mind.withTeam = false;
    this.mind.chosen = {};
    this.mind.moving = null;
    this.#waitingSince = null;
    // O que ia escrever perdeu a graça.
    if (this.#draft) this.#draft.isDropped = true;
    this.#draft = null;
  }

  get #lastSentAt(): number {
    return this.#lastShown?.sentAt ?? this.#around.timeline.now;
  }

  #context = () => ({
    now: this.#around.timeline.now,
    random: this.#random,
    traits: this.traits,
    isOpen: this.#around.isOpen,
    shop: this.#around.shop,
  });

  #before(): Before {
    const { goal, chosen } = this.mind;
    // O desejo muda aos poucos, no lugar: guarda uma cópia.
    const isTimed = goal?.kind === "book" || goal?.kind === "reschedule";
    return { goal: isTimed ? { ...goal, wish: { ...goal.wish } } : goal, chosen };
  }

  #look(): void {
    const { network, log, timeline, call } = this.#around;
    this.#lookAt = null;
    const messages = this.#unread.splice(0);
    this.#lastShown = messages.at(-1) ?? this.#lastShown;
    if (chance(this.#random, 0.7)) network.read(this, messages);
    const sayings = messages.flatMap((message) => this.#read(message));
    const booked = sayings.find((saying) => saying.kind === "booked");
    const lastSentAt = messages.at(-1)?.sentAt ?? timeline.now;
    const isMissingOne = network.missedSince(this) !== null;
    this.mind.isExcused = isMissingOne || lastSentAt - this.#trippedAt < EXCUSE;
    const before = this.#before();
    const reaction = react(this.mind, sayings, this.#context());
    const isScrambled = network.wasScrambled(this, lastSentAt);
    for (const { rule, detail } of reaction.odd) {
      log.report({
        at: timeline.now,
        level: "odd",
        rule: isScrambled ? `uma mensagem atrasada confundiu: ${rule}` : rule,
        detail,
        who: this.name,
      });
    }
    if (this.#regrets && booked) {
      this.#regrets = false;
      this.want({ kind: "cancel", visit: booked.visit });
      return;
    }
    if (reaction.calls) call(this);
    const isAnswering = sayings.some(isQuestion) || this.mind.replied !== null;
    this.#write(reaction, isAnswering ? messages : [], before);
  }

  #read({ text, sentAt }: Shown): Saying[] {
    const { knownTexts, log, timeline } = this.#around;
    return read(text, sentAt).map((saying) => {
      if (saying.kind === "stopped" || saying.kind === "resumed") {
        this.#muting.push({ at: sentAt, isMuted: saying.kind === "stopped" });
      }
      if (saying.kind !== "unknown") return { ...saying, sentAt };
      // O que não se reconhece ou é da equipe, ou é um texto que ninguém previu.
      const isKnown = knownTexts.has(saying.text) || saying.text.startsWith(FROM_TEAM);
      if (!isKnown) {
        const rule = "texto que ninguém esperava";
        log.report({
          at: timeline.now,
          level: "broken",
          rule,
          detail: saying.text,
          who: this.name,
        });
      }
      return { kind: "remark", text: saying.text };
    });
  }

  #write({ says, expects, accepts }: Reaction, to: Shown[], before: Before): void {
    if (says.length === 0) return;
    const { timeline } = this.#around;
    const random = this.#random;
    const isAnswering = to.length > 0;
    const texts = this.#phrase(says, isAnswering);
    const hasTypo = !says.every((text) => texts.includes(text));
    const draft: Draft = { to, before, left: texts.length, isDropped: false, isBlind: false };
    this.#draft = draft;
    let delay = wait(random, 2 * SECOND, 25 * SECOND);
    if (accepts?.kind === "book") delay = Math.max(delay, this.confirmsAt - timeline.now);
    for (const [index, text] of texts.entries()) {
      if (index > 0) delay += wait(random, SECOND, 6 * SECOND);
      timeline.after(delay, "escreve", () => {
        if (draft.isDropped) return;
        draft.left -= 1;
        if (draft.left === 0) {
          this.#draft = null;
          if (accepts) this.#accept(accepts, draft.isBlind);
        }
        this.#send(text, isAnswering);
        const isLate = isAnswering && timeline.now - this.#lastSentAt > PATIENCE_OF_ROBOT;
        if (hasTypo || isLate) this.#trippedAt = Math.max(timeline.now, this.offlineUntil);
        if (expects) this.#waitForAnswer();
      });
    }
  }

  /** Apaga o que ia mandar: chegou outra mensagem, e ela vai ler tudo de novo. */
  #dropDraft(draft: Draft): void {
    draft.isDropped = true;
    this.#draft = null;
    if (draft.to.length === 0) return;
    Object.assign(this.mind, draft.before);
    this.#unread.unshift(...draft.to);
  }

  /** Do jeito dela: cumprimento à parte, erro de digitação. */
  #phrase(says: readonly string[], isAnswering: boolean): string[] {
    const random = this.#random;
    const typed = says.map((text) =>
      !isYes(text) && chance(random, 0.03) ? withTypo(random, text) : text,
    );
    const isOpening = !isAnswering && !GREETINGS.includes(typed[0] ?? "");
    return isOpening && chance(random, 0.25) ? [pick(random, GREETINGS), ...typed] : typed;
  }

  /** Aperta "enviar": texto, áudio ou citação, com ou sem sinal. */
  #send(text: string, isAnswering: boolean): void {
    const { timeline, network, log, offline } = this.#around;
    const random = this.#random;
    if (chance(random, offline)) {
      this.offlineUntil = timeline.now + wait(random, MINUTE, 40 * MINUTE);
      log.count("falha: celular sem sinal");
    }
    const media = !isYes(text) && chance(random, 0.008) ? ("audio" as const) : undefined;
    const quoting = isAnswering && chance(random, 0.05) ? this.#lastShown?.id : undefined;
    const marks = [quoting && "[citando]", media && "[áudio]", text];
    log.say({
      at: timeline.now,
      who: this.name,
      voice: "pessoa",
      text: marks.filter(Boolean).join(" "),
    });
    log.count("mensagem de cliente");
    network.post(this, { text, media, quoting });
  }

  /** Disse "sim". Há quem repita, e quem mude de ideia no segundo seguinte. */
  #accept(accepted: Accepted, isBlind: boolean): void {
    const { timeline } = this.#around;
    const random = this.#random;
    this.yeses.push({ accepted, at: timeline.now, isBlind });
    const next = between(random, SECOND, 6 * SECOND);
    if (chance(random, 0.02)) {
      timeline.after(next, "repete o sim", () => this.#send("sim", false));
    } else if (accepted.kind === "book" && chance(random, 0.015)) {
      this.#regrets = true;
      timeline.after(next, "muda de ideia", () => this.#send(noTo(random, "book"), false));
    }
  }

  #waitForAnswer(): void {
    const { timeline, log, isCalm } = this.#around;
    const since = Math.max(timeline.now, this.offlineUntil);
    this.#waitingSince = since;
    const isStillWaiting = () =>
      this.#waitingSince === since && !this.mind.withTeam && !this.isAttended;
    timeline.at(since + TOO_LONG, "estranha o silêncio", () => {
      if (!isStillWaiting()) return;
      const rule = "ficou dois minutos sem resposta";
      if (isCalm)
        log.report({ at: timeline.now, level: "broken", rule, detail: "", who: this.name });
      else log.count(rule);
    });
    timeline.at(since + wait(this.#random, 4 * MINUTE, 30 * MINUTE), "cutuca", () => {
      if (isStillWaiting()) this.#send(pick(this.#random, NUDGES), false);
    });
  }
}

const voiceOf = ({ text }: Shown) => (text.startsWith(FROM_TEAM) ? "equipe" : "robô");
