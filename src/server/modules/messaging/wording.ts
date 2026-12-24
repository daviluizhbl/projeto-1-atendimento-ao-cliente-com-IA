import { formatDayAndTime, formatPrice, formatTime } from "@/lib/format";
import type { AppointmentInfo, NoticeContent } from "./provider";

/** Um modelo aprovado na Meta. {{1}}, {{2}}... são os `parameters`, na ordem. */
interface Template {
  name: string;
  text: string;
}

/**
 * Os modelos que cada conta do WhatsApp precisa cadastrar, com este nome e este texto. Mudar um
 * aqui exige nova aprovação da Meta. docs/WHATSAPP.md os repete, e um teste confere.
 */
export const TEMPLATES = {
  reminder: {
    name: "agendaia_lembrete",
    text: "Olá! Lembrete do seu horário em {{1}}: {{2}} com {{3}}, {{4}}. Para não receber lembretes, responda PARAR.",
  },
  confirmation: {
    name: "agendaia_confirmacao",
    text: "Olá! Você tem horário em {{1}}: {{2}} com {{3}}, {{4}}. Podemos contar com você? Responda SIM ou NÃO. Para não receber lembretes, responda PARAR.",
  },
  offer: {
    name: "agendaia_vaga",
    text: "Olá! Abriu um horário em {{1}}: {{2}} com {{3}}, {{4}}, por {{5}}. Quer ficar com ele? Responda SIM ou NÃO até as {{6}}. O horário é de quem confirmar primeiro.",
  },
  booked: {
    name: "agendaia_marcado",
    text: "Olá! Seu horário em {{1}} está marcado: {{2}} com {{3}}, {{4}}. Para remarcar ou cancelar, responda por aqui.",
  },
  rescheduled: {
    name: "agendaia_remarcado",
    text: "Olá! Seu horário em {{1}} mudou. Agora é {{2}} com {{3}}, {{4}}. Se não puder, responda por aqui.",
  },
  cancelled: {
    name: "agendaia_cancelado",
    text: "Olá! Seu horário em {{1}} foi cancelado: {{2}} com {{3}}, {{4}}. Para marcar outro, responda por aqui.",
  },
} as const satisfies Record<string, Template>;

/** Modelo da categoria de autenticação: o texto é da própria Meta. */
export const CODE_TEMPLATE = "agendaia_codigo";
export const TEMPLATE_LANGUAGE = "pt_BR";

export interface Wording {
  template: string;
  parameters: string[];
  /** A frase completa, como o cliente a lê. */
  text: string;
}

export function wordingOf(content: NoticeContent): Wording {
  switch (content.kind) {
    case "appointment_reminder":
      return fill(
        content.asksForConfirmation ? TEMPLATES.confirmation : TEMPLATES.reminder,
        appointmentOf(content),
      );
    case "waitlist_offer":
      return fill(TEMPLATES.offer, [
        ...appointmentOf(content),
        formatPrice(content.priceCents),
        formatTime(content.expiresAt, content.timezone),
      ]);
    case "appointment_notice":
      return fill(TEMPLATES[content.change], appointmentOf(content));
  }
}

const appointmentOf = (info: AppointmentInfo): string[] => [
  info.businessName,
  info.serviceName,
  info.professionalName,
  formatDayAndTime(info.startsAt, info.timezone),
];

function fill({ name, text }: Template, values: string[]): Wording {
  // A Meta recusa parâmetro com quebra de linha, tabulação ou muitos espaços seguidos.
  const parameters = values.map((value) => value.replace(/\s+/g, " ").trim());
  return {
    template: name,
    parameters,
    text: text.replace(/\{\{(\d)\}\}/g, (_, position) => parameters[Number(position) - 1] ?? ""),
  };
}
