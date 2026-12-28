// A página pública como o navegador a usa: pede o código, espera a mensagem chegar ao celular,
// digita e segue com o cookie que recebeu.

import { InvalidCodeError } from "@/server/modules/public-page/errors";
import { confirmCode, sendCode } from "@/server/modules/public-page/phone-verification";
import type { PublicBusiness } from "@/server/modules/public-page/public-business";
import { findVisitor, visitorCookie, type Visitor } from "@/server/modules/public-page/visitor";
import { AppError } from "@/server/platform/errors";
import { getRedis, isRedisReachable } from "@/server/platform/redis";
import type { Random } from "../../comum/sorteio.ts";
import type { Person } from "./person.ts";
import { idFrom } from "./plans.ts";
import type { Record as Log } from "./record.ts";
import type { Shop } from "./shop.ts";
import { chance, wait } from "./streams.ts";
import { MINUTE, SECOND, type Timeline } from "./timeline.ts";

interface Setup {
  shop: Shop;
  timeline: Timeline;
  log: Log;
  random: Random;
}

/** O que a pessoa veio fazer, depois de provar que o telefone é dela. */
export type Errand = (visitor: Visitor) => Promise<void>;

interface Asked {
  id: string;
  expiresAt: number;
}

/** O endereço de cada um na internet: o limite de códigos por endereço é por pessoa. */
const addressOf = ({ digits }: Person): string => {
  const number = Number(digits.slice(-8));
  return [10, (number >> 16) & 255, (number >> 8) & 255, number & 255].join(".");
};

export class Page {
  readonly #setup: Setup;
  /** O cookie da última visita de cada um. */
  readonly #cookies = new Map<Person, string>();

  constructor(setup: Setup) {
    this.#setup = setup;
  }

  get #now(): Date {
    return new Date(this.#setup.timeline.now);
  }

  get #business(): PublicBusiness {
    const { id: tenantId, slug, name } = this.#setup.shop;
    return { tenantId, slug, name };
  }

  /** O limite de códigos por hora é contado no Redis, que não vive no tempo virtual. */
  async forgetLimits(): Promise<void> {
    if (!isRedisReachable()) return;
    const keys = await getRedis().keys("phone-code:*");
    if (keys.length > 0) await getRedis().del(keys);
  }

  /** Entra com o telefone, se a visita anterior já acabou, e faz o que veio fazer. */
  async enter(person: Person, errand: Errand): Promise<void> {
    const cookie = this.#cookies.get(person);
    const visitor = cookie && (await this.#visitorOf(cookie));
    if (visitor) await errand(visitor);
    else await this.#ask(person, errand);
  }

  #visitorOf = (cookie: string): Promise<Visitor | null> =>
    findVisitor(this.#business, new Headers({ cookie }), this.#now);

  async #ask(person: Person, errand: Errand, isLastTry = false): Promise<void> {
    const { timeline, log, random } = this.#setup;
    log.count("página: pediu um código");
    try {
      const phone = `+${person.digits}`;
      const sent = await sendCode(this.#business, phone, addressOf(person), this.#now);
      this.#wait(person, { id: sent.id, expiresAt: sent.expiresAt.getTime() }, errand);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      log.count(`recusa ${error.code}`);
      // "Tente de novo em alguns minutos."
      if (error.code !== "messaging_unavailable" || isLastTry) return;
      timeline.after(wait(random, MINUTE, 5 * MINUTE), "pede outro código", () =>
        this.#ask(person, errand, true),
      );
    }
  }

  /** De olho no celular. Um código de antes pode chegar primeiro: ela tenta, e não serve. */
  #wait(person: Person, asked: Asked, errand: Errand): void {
    const { timeline, random } = this.#setup;
    person.awaitCode((code, key) =>
      timeline.after(wait(random, 3 * SECOND, 40 * SECOND), "digita o código", async () => {
        if (key === `phone_verification:${asked.id}`)
          return this.#type(person, asked, code, errand);
        await this.#mustRefuse(person, asked.id, code, "o código de outro pedido abriu a página");
        this.#wait(person, asked, errand);
      }),
    );
  }

  async #type(person: Person, asked: Asked, code: string, errand: Errand): Promise<void> {
    const { timeline, log, random } = this.#setup;
    if (chance(random, 0.05)) {
      const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
      await this.#mustRefuse(person, asked.id, wrong, "um código errado abriu a página");
    }
    const key = idFrom(random);
    let cookie = await this.#confirm(asked.id, code, key);
    const isExpired = timeline.now >= asked.expiresAt;
    if (cookie && isExpired) this.#complain("um código vencido abriu a página", person);
    if (!cookie && !isExpired) this.#complain("o código certo foi recusado", person);
    if (!cookie) {
      log.count("página: o código venceu");
      return;
    }
    if (chance(random, 0.03)) {
      // A resposta se perdeu, e o navegador repetiu o pedido: vale o cookie novo.
      const lost = cookie;
      cookie = await this.#confirm(asked.id, code, key);
      if (await this.#visitorOf(lost)) this.#complain("dois cookies para uma visita só", person);
    }
    const visitor = cookie && (await this.#visitorOf(cookie));
    if (!cookie || !visitor || visitor.phone !== `+${person.digits}`) {
      this.#complain("a página não reconheceu quem confirmou o telefone", person);
      return;
    }
    this.#cookies.set(person, cookie);
    log.count("página: entrou com o telefone");
    await errand(visitor);
  }

  async #mustRefuse(person: Person, id: string, code: string, rule: string): Promise<void> {
    if (await this.#confirm(id, code, idFrom(this.#setup.random))) this.#complain(rule, person);
    else this.#setup.log.count("página: código recusado, com razão");
  }

  /** O cookie da visita, ou nulo se o código não serviu. */
  async #confirm(id: string, code: string, key: string): Promise<string | null> {
    try {
      const request = { scope: "simulador.codigo", key };
      const token = await confirmCode(this.#business, { id, code }, request, this.#now);
      return visitorCookie(this.#business, token).split(";")[0] ?? null;
    } catch (error) {
      if (error instanceof InvalidCodeError) return null;
      throw error;
    }
  }

  #complain(rule: string, { name: who }: Person): void {
    const { log, timeline } = this.#setup;
    log.report({ at: timeline.now, level: "broken", rule, detail: "", who });
  }
}
