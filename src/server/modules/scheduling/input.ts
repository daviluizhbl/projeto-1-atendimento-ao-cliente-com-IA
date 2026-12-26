import { z } from "zod";
import { overlaps } from "@/lib/ranges";
import { daysBetween } from "@/lib/time";
import { phoneSchema } from "@/server/modules/customers/phone";
import type { CustomerChoice } from "@/server/modules/customers/resolve-customer";
import { date, id, instant, text } from "@/server/platform/http/fields";
import type { WeeklyInterval } from "./availability";

// O que as rotas de agenda aceitam. Formato, só: se o horário existe e quem pode mexer nele,
// quem decide são os módulos, dentro da transação.

const MAX_SPAN_DAYS = 31;

const name = text(120);

/** Datas locais do negócio, as duas incluídas. */
const span = z.strictObject({ from: date, to: date });

const isShortSpan = ({ from, to }: z.infer<typeof span>): boolean =>
  from <= to && daysBetween(from, to) < MAX_SPAN_DAYS;
const SPAN_PROBLEM = {
  path: ["to"],
  error: `Escolha um período de até ${MAX_SPAN_DAYS} dias, com o fim depois do início.`,
};

export const openingsQuery = span
  .extend({ serviceId: id, professionalId: id.nullable().default(null) })
  .refine(isShortSpan, SPAN_PROBLEM);

export const agendaQuery = span
  .extend({ professionalId: id.nullable().default(null) })
  .refine(isShortSpan, SPAN_PROBLEM);

const slotFields = {
  serviceId: id,
  /** Nulo ou ausente: quem estiver livre. */
  professionalId: id.nullable().default(null),
  startsAt: instant,
};

const waitFields = {
  serviceId: id,
  professionalId: id.nullable().default(null),
  from: instant,
  until: instant,
};

/** Quem será atendido: alguém já cadastrado, ou os dados de quem está chegando. */
const customerFields = {
  customerId: id.optional(),
  customerName: name.optional(),
  customerPhone: phoneSchema.optional(),
};

type CustomerFields = z.infer<z.ZodObject<typeof customerFields>>;

const choosesOneCustomer = ({ customerId, customerName, customerPhone }: CustomerFields) =>
  (customerId === undefined) !== (customerName === undefined && customerPhone === undefined);
const CUSTOMER_PROBLEM = {
  path: ["customerName"],
  error: "Escolha um cliente ou informe nome ou telefone.",
};

const toCustomerChoice = ({
  customerId,
  customerName,
  customerPhone,
}: CustomerFields): CustomerChoice =>
  customerId === undefined ? { name: customerName, phone: customerPhone } : { id: customerId };

export const staffBookingBody = z
  .strictObject({ ...slotFields, ...customerFields })
  .refine(choosesOneCustomer, CUSTOMER_PROBLEM)
  .transform(({ serviceId, professionalId, startsAt, ...customer }) => ({
    serviceId,
    professionalId,
    startsAt,
    customer: toCustomerChoice(customer),
  }));

export const staffWaitBody = z
  .strictObject({ ...waitFields, ...customerFields })
  .refine(choosesOneCustomer, CUSTOMER_PROBLEM)
  .transform(({ serviceId, professionalId, from, until, ...customer }) => ({
    serviceId,
    professionalId,
    from,
    until,
    customer: toCustomerChoice(customer),
  }));

/** Na página pública, a pessoa sempre diz o nome. */
const ownName = text(120, "Informe seu nome.");

/** O preço do resumo a que a pessoa disse sim. */
const priceSeen = {
  expectedPriceCents: z.int("Informe o preço mostrado.").min(0, "Informe o preço mostrado."),
};

/** Na página pública, o telefone é o que a pessoa confirmou: não vem no pedido. */
export const customerBookingBody = z.strictObject({
  ...slotFields,
  ...priceSeen,
  customerName: ownName,
});
export const customerAcceptBody = z.strictObject(priceSeen);
export const customerWaitBody = z.strictObject({ ...waitFields, customerName: ownName });

export const rescheduleBody = z.strictObject({
  startsAt: instant,
  /** Ausente: continua com quem já ia atender. Nulo: quem estiver livre. */
  professionalId: id.nullable().optional(),
});

/** Vazio: terminou na hora prevista. */
export const completionBody = z.strictObject({ endedAt: instant.nullable().default(null) });

/** Os horários para onde um agendamento pode ir. Sem profissional, os de quem já ia atender. */
export const movesQuery = span
  .extend({ professionalId: id.nullable().optional() })
  .refine(isShortSpan, SPAN_PROBLEM);

export const timeBlockBody = z
  .strictObject({
    /** Sempre informado: esquecê-lo não pode fechar o negócio inteiro, que é o nulo. */
    professionalId: id.nullable(),
    startsAt: instant,
    endsAt: instant,
    reason: text(200).nullable().default(null),
  })
  .refine(({ startsAt, endsAt }) => startsAt < endsAt, {
    path: ["endsAt"],
    error: "O fim precisa ser depois do início.",
  });

const minuteOfDay = z
  .int("Horário inválido.")
  .min(0, "Horário inválido.")
  .max(1440, "Horário inválido.");

const weeklyFields = {
  weekday: z.int("Dia inválido.").min(0, "Dia inválido.").max(6, "Dia inválido."),
  startMinute: minuteOfDay,
  endMinute: minuteOfDay,
};

const startsBeforeEnd = ({ startMinute, endMinute }: WeeklyInterval) => startMinute < endMinute;
const ORDER_PROBLEM = "O fim precisa ser depois do início.";

const toRange = ({ startMinute, endMinute }: WeeklyInterval) => ({
  start: startMinute,
  end: endMinute,
});

const doNotOverlap = (intervals: readonly WeeklyInterval[]): boolean =>
  intervals.every((interval, index) =>
    intervals
      .slice(index + 1)
      .every(
        (other) =>
          interval.weekday !== other.weekday || !overlaps(toRange(interval), toRange(other)),
      ),
  );
const OVERLAP_PROBLEM = "Há horários sobrepostos no mesmo dia.";

/** Intervalos que se repetem toda semana: turnos ou o funcionamento do negócio. */
export const weeklyIntervals = z
  .array(z.strictObject(weeklyFields).refine(startsBeforeEnd, ORDER_PROBLEM))
  .max(100, "Horários demais.")
  .refine(doNotOverlap, OVERLAP_PROBLEM);

/** Turnos e pausas da semana inteira. */
export const weeklyScheduleBody = z.strictObject({
  shifts: weeklyIntervals,
  breaks: z
    .array(
      z
        .strictObject({ ...weeklyFields, label: text(60).nullable().default(null) })
        .refine(startsBeforeEnd, ORDER_PROBLEM),
    )
    .max(100, "Horários demais.")
    .refine(doNotOverlap, OVERLAP_PROBLEM),
});
