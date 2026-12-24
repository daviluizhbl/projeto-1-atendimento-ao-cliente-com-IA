import { z } from "zod";
import { overlaps } from "@/lib/ranges";
import { daysBetween } from "@/lib/time";
import { phoneSchema } from "@/server/modules/customers/phone";
import type { CustomerChoice } from "@/server/modules/customers/resolve-customer";
import { MINUTE_MS, type WeeklyInterval } from "./availability";

// O que as rotas de agenda aceitam. Formato, só: se o horário existe e quem pode mexer nele,
// quem decide são os módulos, dentro da transação.

const MAX_SPAN_DAYS = 31;

/** Antes ou depois disso é engano, e o Postgres e o JavaScript nem escrevem igual. */
const isPlausible = (date: string): boolean => "2000" <= date && date < "2100";

/** Uma linha: quebra ou caractere de controle estragaria a mensagem ao cliente. */
const text = (maxLength: number) =>
  z
    .string("Preencha este campo.")
    .trim()
    .min(1, "Preencha este campo.")
    .max(maxLength, `Use até ${maxLength} caracteres.`)
    .regex(/^\P{Cc}*$/u, "Há um caractere que não é aceito.");

const name = text(120);

const id = z.uuid("Identificador inválido.");
export const idParams = z.object({ id });

const date = z.iso.date("Use o formato AAAA-MM-DD.").refine(isPlausible, "Data inválida.");

const instant = z.iso
  .datetime({ offset: true, error: "Informe data, hora e fuso." })
  .refine(isPlausible, "Data inválida.")
  .transform((typed) => new Date(typed))
  .refine((value) => value.getTime() % MINUTE_MS === 0, "Informe um horário em minuto inteiro.");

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

/** Na página pública, o telefone é o que a pessoa confirmou: não vem no pedido. */
export const customerBookingBody = z.strictObject({ ...slotFields, customerName: name });
export const customerWaitBody = z.strictObject({ ...waitFields, customerName: name });

export const rescheduleBody = z.strictObject({
  startsAt: instant,
  /** Ausente: continua com quem já ia atender. Nulo: quem estiver livre. */
  professionalId: id.nullable().optional(),
});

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

/** Turnos e pausas da semana inteira. */
export const weeklyScheduleBody = z.strictObject({
  shifts: z
    .array(z.strictObject(weeklyFields).refine(startsBeforeEnd, ORDER_PROBLEM))
    .max(100, "Horários demais.")
    .refine(doNotOverlap, OVERLAP_PROBLEM),
  breaks: z
    .array(
      z
        .strictObject({ ...weeklyFields, label: text(60).nullable().default(null) })
        .refine(startsBeforeEnd, ORDER_PROBLEM),
    )
    .max(100, "Horários demais.")
    .refine(doNotOverlap, OVERLAP_PROBLEM),
});
