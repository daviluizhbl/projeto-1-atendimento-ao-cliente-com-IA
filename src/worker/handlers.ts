import type { Interpret } from "@/server/modules/ai/interpreter";
import { recordChange, recordOffer, recordReminder } from "@/server/modules/conversations/notices";
import {
  composeMessage,
  failMessage,
  markFailed,
  settleMessage,
} from "@/server/modules/conversations/outgoing";
import { createTurn, giveUp } from "@/server/modules/conversations/turn";
import { undoDelivery, type EventHandlers } from "@/server/modules/outbox/process-event";
import { composeChangeNotice } from "@/server/modules/scheduling/change-notice";
import {
  composeReminder,
  failReminder,
  settleReminder,
} from "@/server/modules/scheduling/reminder-delivery";
import { expireEntry } from "@/server/modules/scheduling/waitlist/entries";
import {
  composeOffer,
  recordNotice,
  undoNotice,
} from "@/server/modules/scheduling/waitlist/offer-delivery";
import { offerOpenTime } from "@/server/modules/scheduling/waitlist/offer-open-time";
import { expireOffer } from "@/server/modules/scheduling/waitlist/offers";
import { untilQuietEnds } from "@/server/modules/scheduling/waitlist/quiet-hours";
import { searchAgain } from "@/server/modules/scheduling/waitlist/search-again";

/** Quem cuida de cada tipo de evento. Sem `interpret`, as conversas seguem só pelo menu. */
export function createHandlers(interpret: Interpret | null): EventHandlers {
  const handlers: EventHandlers = {
    "reminder.due": {
      compose: composeReminder,
      finish: async (db, event, delivery) => {
        await settleReminder(db, event, delivery);
        if (delivery) await recordReminder(db, event, delivery);
      },
      abandon: failReminder,
    },
    "appointment.changed": {
      compose: composeChangeNotice,
      finish: async (db, event, delivery) => {
        if (delivery) await recordChange(db, event, delivery);
      },
    },
    "agenda.released": {
      postpone: untilQuietEnds,
      finish: (db, { tenantId, payload: { professionalId, from, until }, now }) =>
        offerOpenTime(
          db,
          tenantId,
          { professionalIds: [professionalId], from: new Date(from), until: new Date(until) },
          now,
        ),
    },
    "waitlist.offered": {
      compose: composeOffer,
      finish: async (db, event, delivery) => {
        if (!delivery) return;
        await recordNotice(db, event, delivery.sentAt);
        await recordOffer(db, event, delivery);
      },
      abandon: undoNotice,
    },
    "waitlist.offer_expired": {
      finish: (db, { tenantId, payload, now }) => expireOffer(db, tenantId, payload.offerId, now),
    },
    "waitlist.returned": {
      postpone: untilQuietEnds,
      finish: (db, { tenantId, payload, now }) => searchAgain(db, tenantId, payload.entryId, now),
    },
    "waitlist.entry_expired": {
      finish: (db, { tenantId, payload, now }) => expireEntry(db, tenantId, payload.entryId, now),
    },
    "conversation.received": { work: createTurn(interpret), abandon: giveUp },
    "message.queued": {
      compose: composeMessage,
      finish: settleMessage,
      abandon: failMessage,
    },
    "delivery.failed": {
      finish: async (db, event) => {
        // Nesta ordem: desfazer trava agenda e conversa, e a mensagem vem depois delas.
        await undoDelivery(db, event, handlers);
        await markFailed(db, event.tenantId, event.payload.eventId, event.payload.code);
      },
    },
  };
  return handlers;
}
