import { getEnv } from "@/server/platform/config/env";
import { getLogger } from "@/server/platform/logging/logger";
import type { EmailProvider } from "./provider";

/** Não envia nada: só registra que enviaria. Para desenvolvimento, demonstração e testes. */
export const fakeEmailProvider: EmailProvider = {
  name: "fake",

  async send({ content }) {
    if (getEnv().NODE_ENV === "development") {
      // Sem um e-mail de verdade, este é o único jeito de quem programa abrir o link.
      getLogger().warn(`e-mail (${content.kind}), só em desenvolvimento: ${content.url}`);
    }
  },
};
