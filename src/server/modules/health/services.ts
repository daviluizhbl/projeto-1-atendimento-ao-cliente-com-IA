import { getEnv } from "@/server/platform/config/env";

/** O que a plataforma tem ligado. `fake` não sai para lugar nenhum: é demonstração. */
export type ServiceMode = "real" | "fake" | "off";

export interface Services {
  ai: ServiceMode;
  whatsapp: ServiceMode;
  email: ServiceMode;
}

/** Vale para todos os negócios: vem do ambiente, e não do cadastro. */
export function describeServices(): Services {
  const { AI_PROVIDER, WHATSAPP_ACCESS_TOKEN, EMAIL_PROVIDER } = getEnv();
  return {
    ai: AI_PROVIDER === "off" || AI_PROVIDER === "fake" ? AI_PROVIDER : "real",
    whatsapp: WHATSAPP_ACCESS_TOKEN ? "real" : "off",
    email: EMAIL_PROVIDER,
  };
}
