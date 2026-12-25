import { z } from "zod";
import { idList, longText, optional, text, whole } from "@/server/platform/http/fields";

// O que as rotas de cadastro aceitam.

const DAY_MINUTES = 24 * 60;
const MAX_ADVANCE_DAYS = 365;

export const serviceBody = z.strictObject({
  name: text(80),
  description: optional(longText(500)),
  durationMinutes: whole(5, DAY_MINUTES),
  priceCents: z
    .int("Informe o preço.")
    .min(0, "O preço não pode ser negativo.")
    .max(100_000_00, "Preço alto demais."),
  bufferBeforeMinutes: whole(0, 240),
  bufferAfterMinutes: whole(0, 240),
  minAdvanceMinutes: whole(0, 30 * DAY_MINUTES),
  maxAdvanceDays: whole(1, MAX_ADVANCE_DAYS),
  active: z.boolean(),
  /** Quem executa. */
  professionalIds: idList(200),
});

export const professionalBody = z.strictObject({
  name: text(80),
  active: z.boolean(),
  /** O que executa. */
  serviceIds: idList(200),
});
