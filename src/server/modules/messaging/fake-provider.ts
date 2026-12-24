import { getEnv } from "@/server/platform/config/env";
import { getLogger } from "@/server/platform/logging/logger";
import type { MessagingProvider } from "./provider";

/** Não envia nada: só registra que enviaria. Para desenvolvimento, demonstração e testes. */
export const fakeProvider: MessagingProvider = {
  name: "fake",

  async send({ idempotencyKey, content }) {
    if (content.kind === "verification_code" && getEnv().NODE_ENV === "development") {
      // Sem um WhatsApp de verdade, este é o único jeito de quem programa ver o código.
      getLogger().warn(`código de verificação, só em desenvolvimento: ${content.code}`);
    }
    return { externalId: `fake-${idempotencyKey}` };
  },
};
