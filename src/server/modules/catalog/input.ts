import { z } from "zod";
import {
  idList,
  listChanges,
  longText,
  optional,
  text,
  whole,
} from "@/server/platform/http/fields";

// O que as rotas de cadastro aceitam. Quem cria manda tudo; quem edita, só o que mudou: uma tela
// aberta há tempo não desfaz o que outra salvou.

const DAY_MINUTES = 24 * 60;
const MAX_ADVANCE_DAYS = 365;
const MAX_LINKS = 200;

const serviceFields = z.strictObject({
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
});

/** `professionalIds`: quem executa. */
export const serviceBody = serviceFields.extend({ professionalIds: idList(MAX_LINKS) });
export const serviceChanges = serviceFields
  .partial()
  .extend({ professionals: listChanges(MAX_LINKS) });

const professionalFields = z.strictObject({ name: text(80), active: z.boolean() });

/** `serviceIds`: o que executa. */
export const professionalBody = professionalFields.extend({ serviceIds: idList(MAX_LINKS) });
export const professionalChanges = professionalFields
  .partial()
  .extend({ services: listChanges(MAX_LINKS) });
