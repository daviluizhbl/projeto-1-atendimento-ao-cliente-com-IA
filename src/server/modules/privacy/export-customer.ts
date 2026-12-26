import type {
  ActorType,
  AppointmentSource,
  AppointmentStatus,
  ConversationStatus,
  MessageStatus,
  ReminderStatus,
  WaitlistOfferStatus,
  WaitlistStatus,
} from "@/generated/prisma/enums";
import { formatPrice } from "@/lib/format";
import { localIso } from "@/lib/time";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

// Tudo o que o negócio guarda sobre um cliente, para entregar a ele. É um arquivo para quem não
// conhece o sistema: por isso os nomes em português. De quem o atendeu vai só o nome que ele já
// conhece da agenda; quem da equipe escreveu é "equipe".

export type CustomerExport = Awaited<ReturnType<typeof exportCustomer>>;

const NAME = { select: { name: true } } as const;

export const exportCustomer = (
  tenantId: string,
  customerId: string,
  actor: Actor,
  now = new Date(),
) =>
  withTenant(tenantId, async (db) => {
    const { name: business, timezone } = await db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { name: true, timezone: true },
    });
    const customer = await db.customer.findFirst({
      where: { tenantId, id: customerId, anonymizedAt: null },
      include: {
        appointments: {
          orderBy: { startsAt: "asc" },
          include: { service: NAME, professional: NAME, reminders: { orderBy: { dueAt: "asc" } } },
        },
        waitlistEntries: {
          orderBy: { createdAt: "asc" },
          include: {
            service: NAME,
            professional: NAME,
            offers: { orderBy: { createdAt: "asc" }, include: { professional: NAME } },
          },
        },
        conversations: {
          orderBy: { createdAt: "asc" },
          include: {
            messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
            aiRuns: { orderBy: { createdAt: "asc" } },
          },
        },
      },
    });
    if (!customer) throw new NotFoundError("Não encontramos este cliente.");
    const { phone } = customer;
    const verifications = phone
      ? await db.phoneVerification.findMany({
          where: { tenantId, phone },
          orderBy: { createdAt: "asc" },
        })
      : [];
    await recordAudit(db, tenantId, actor, {
      entityType: "customer",
      entityId: customerId,
      action: "exported",
    });

    const at = (instant: Date) => localIso(instant, timezone);
    const maybeAt = (instant: Date | null) => instant && at(instant);
    return {
      geradoEm: at(now),
      negocio: business,
      cadastro: {
        nome: customer.name,
        telefone: phone,
        idNoWhatsApp: customer.whatsappUserId,
        desde: at(customer.createdAt),
        alteradoEm: at(customer.updatedAt),
        pediuParaNaoReceberAvisosEm: maybeAt(customer.optedOutAt),
      },
      horarios: customer.appointments.map((appointment) => ({
        inicio: at(appointment.startsAt),
        fim: at(appointment.endsAt),
        servico: appointment.service.name,
        profissional: appointment.professional.name,
        preco: formatPrice(appointment.priceCents),
        situacao: APPOINTMENT[appointment.status],
        marcadoPor: SOURCE[appointment.source],
        marcadoEm: at(appointment.createdAt),
        lembretes: appointment.reminders.map(({ dueAt, status, sentAt }) => ({
          previstoPara: at(dueAt),
          situacao: REMINDER[status],
          enviadoEm: maybeAt(sentAt),
        })),
      })),
      listaDeEspera: customer.waitlistEntries.map((entry) => ({
        servico: entry.service.name,
        profissional: entry.professional?.name ?? "qualquer um",
        entre: at(entry.earliestAt),
        e: at(entry.latestAt),
        situacao: ENTRY[entry.status],
        desde: at(entry.createdAt),
        ofertas: entry.offers.map((offer) => ({
          inicio: at(offer.startsAt),
          fim: at(offer.endsAt),
          profissional: offer.professional.name,
          situacao: OFFER[offer.status],
          avisadoEm: maybeAt(offer.notifiedAt),
        })),
      })),
      conversas: customer.conversations.map((conversation) => ({
        desde: at(conversation.createdAt),
        assunto: conversation.category,
        situacao: CONVERSATION[conversation.status],
        mensagens: conversation.messages.map(({ createdAt, authorType, body, status }) => ({
          em: at(createdAt),
          de: AUTHOR[authorType],
          texto: body,
          situacao: MESSAGE[status],
        })),
        oQueAInteligenciaArtificialEntendeu: conversation.aiRuns
          .filter(({ output }) => output !== null)
          .map(({ createdAt, output }) => ({ em: at(createdAt), resultado: output })),
      })),
      confirmacoesDeTelefone: verifications.map(({ createdAt, consumedAt }) => ({
        pedidaEm: at(createdAt),
        confirmadaEm: maybeAt(consumedAt),
      })),
    };
  });

const APPOINTMENT: Record<AppointmentStatus, string> = {
  pending_confirmation: "a confirmar",
  confirmed: "confirmado",
  completed: "concluído",
  no_show: "não compareceu",
  cancelled: "cancelado",
  rescheduled: "remarcado",
};

const SOURCE: Record<AppointmentSource, string> = {
  panel: "equipe",
  public_page: "página pública",
  whatsapp: "WhatsApp",
};

const REMINDER: Record<ReminderStatus, string> = {
  scheduled: "programado",
  sent: "enviado",
  skipped: "não enviado",
  failed: "não entregue",
};

const ENTRY: Record<WaitlistStatus, string> = {
  waiting: "esperando",
  offered: "com uma oferta sem resposta",
  booked: "marcou",
  expired: "venceu",
  cancelled: "saiu da lista",
};

const OFFER: Record<WaitlistOfferStatus, string> = {
  pending: "sem resposta",
  accepted: "aceita",
  declined: "recusada",
  expired: "venceu",
  lost: "aceita depois de outra pessoa marcar",
};

const CONVERSATION: Record<ConversationStatus, string> = {
  automated: "com o robô",
  waiting_human: "esperando a equipe",
  human: "com a equipe",
  closed: "encerrada",
};

const AUTHOR: Record<ActorType, string> = {
  customer: "cliente",
  user: "equipe",
  ai: "inteligência artificial",
  system: "robô",
};

const MESSAGE: Record<MessageStatus, string> = {
  received: "recebida",
  draft: "rascunho, não enviada",
  queued: "na fila",
  sent: "enviada",
  delivered: "entregue",
  read: "lida",
  failed: "não entregue",
  discarded: "descartada, não enviada",
};
