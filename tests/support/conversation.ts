import { randomUUID } from "node:crypto";
import { addSeconds } from "date-fns";
import type { Interpret } from "@/server/modules/ai/interpreter";
import { receiveMessage } from "@/server/modules/conversations/receive";
import type { Processing } from "@/server/modules/outbox/process-event";
import { createHandlers } from "@/worker/handlers";
import { addMinutes, adminDb, uniquePhone } from "./fixtures";
import { processEvents } from "./outbox";
import { NOW } from "./scheduling";

interface ChatOptions {
  /** De quem escreve. Sem ele, é alguém que o negócio ainda não conhece. */
  phone?: string | null;
  interpret?: Interpret | null;
  startsAt?: Date;
}

/**
 * Uma pessoa conversando com o negócio pelo WhatsApp: o que ela escreve entra como o webhook
 * entrega, e o que recebe é o que o worker mandou. O relógio anda a cada mensagem.
 */
export function startChat(
  { tenantId, channel }: { tenantId: string; channel: { id: string; tenantId: string } },
  { phone = uniquePhone(), interpret = null, startsAt = NOW }: ChatOptions = {},
) {
  let now = startsAt;
  const handlers = createHandlers(interpret);

  /** O worker trabalha, e a pessoa vê o que chegou. */
  const receive = async (overrides: Partial<Processing> = {}): Promise<string[]> => {
    now = addSeconds(now, 2);
    const sent = await processEvents(tenantId, now, { handlers, ...overrides });
    return sent.flatMap(({ to, content }) =>
      to.phone === phone && content.kind === "text" ? [content.text] : [],
    );
  };

  const send = async (text: string, quotedId: string | null = null, after = 5): Promise<void> => {
    now = addSeconds(now, after);
    const from = { phone, whatsappUserId: null };
    const externalId = `wamid.${randomUUID()}`;
    const message = { externalId, from, profileName: "Bia", sentAt: now, quotedId, text };
    await receiveMessage(channel, message, now);
  };

  /** Escreve sem esperar resposta: ela sai na próxima vez que o worker trabalhar. */
  const write = async (...texts: string[]): Promise<void> => {
    for (const text of texts) await send(text);
  };

  return {
    phone,
    now: () => now,
    wait: (minutes: number) => (now = addMinutes(now, minutes)),
    write,
    receive,
    /** Escreve e devolve as respostas, juntas. */
    async say(...texts: string[]): Promise<string> {
      await write(...texts);
      return (await receive()).join("\n---\n");
    },
    /** O mesmo, citando uma mensagem, como quem a arrasta para o lado no WhatsApp. */
    async replyTo(quotedId: string | null, text: string): Promise<string> {
      await send(text, quotedId);
      return (await receive()).join("\n---\n");
    },
    /** O mesmo, um segundo depois do que acabou de chegar: não deu tempo de ler. */
    async blurt(text: string, quotedId: string | null = null): Promise<string> {
      await send(text, quotedId, 1);
      return (await receive()).join("\n---\n");
    },
    /** A conversa mais recente desta pessoa, como está no banco. */
    stored: () =>
      adminDb.conversation.findFirstOrThrow({
        where: { tenantId, customer: { phone } },
        orderBy: { id: "desc" },
        include: { messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      }),
  };
}

export type Chat = ReturnType<typeof startChat>;
