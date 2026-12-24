import type { EventHandlers } from "@/server/modules/outbox/process-event";
import { composeReminder, settleReminder } from "@/server/modules/scheduling/reminder-delivery";
import { expireEntry } from "@/server/modules/scheduling/waitlist/entries";
import { composeOffer, recordNotice } from "@/server/modules/scheduling/waitlist/offer-delivery";
import { offerOpenTime } from "@/server/modules/scheduling/waitlist/offer-open-time";
import { expireOffer } from "@/server/modules/scheduling/waitlist/offers";
import { searchAgain } from "@/server/modules/scheduling/waitlist/search-again";

/** Quem cuida de cada tipo de evento. */
export const handlers: EventHandlers = {
  "reminder.due": {
    compose: composeReminder,
    finish: (db, event, sent) => settleReminder(db, event, sent ? "sent" : "skipped"),
    abandon: (db, event) => settleReminder(db, event, "failed"),
  },
  "agenda.released": {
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
    finish: async (db, event, sent) => {
      if (sent) await recordNotice(db, event);
    },
  },
  "waitlist.offer_expired": {
    finish: (db, { tenantId, payload, now }) => expireOffer(db, tenantId, payload.offerId, now),
  },
  "waitlist.returned": {
    finish: (db, { tenantId, payload, now }) => searchAgain(db, tenantId, payload.entryId, now),
  },
  "waitlist.entry_expired": {
    finish: (db, { tenantId, payload, now }) => expireEntry(db, tenantId, payload.entryId, now),
  },
};
