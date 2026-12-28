import { formatTime } from "@/lib/format";
import { addDaysToDate, instantAt, localDate, weekdayOf } from "@/lib/time";
import { createInterpreter } from "@/server/modules/ai/interpreter";
import type { Interpretation } from "@/server/modules/ai/output";
import type { AiProvider } from "@/server/modules/ai/provider";
import { findDraft, type HandoffReason } from "@/server/modules/conversations/handoff";
import { receiveMessage } from "@/server/modules/conversations/receive";
import { readState } from "@/server/modules/conversations/state";
import { processEvent } from "@/server/modules/outbox/process-event";
import { searchOpenings } from "@/server/modules/scheduling/search-openings";
import { createHandlers } from "@/worker/handlers";
import { createBusiness, TIMEZONE, type BusinessIds } from "./business.ts";
import { MemoryDb, VISITOR_PHONE } from "./memory-db.ts";
import { reader } from "./reader.ts";
import { using, withTenant } from "./stand-ins/db.ts";
import { takeLastError } from "./stand-ins/logger.ts";

export interface Line {
  id: string;
  from: "visitor" | "business";
  text: string;
  at: Date;
}

/** Um atendimento na folha do dia. Minutos desde a meia-noite, na hora do negócio. */
export interface Visit {
  id: string;
  startMinute: number;
  endMinute: number;
  service: string;
  customer: string;
  isVisitor: boolean;
  /** Falta o cliente dizer que vem. */
  isUnconfirmed: boolean;
}

export interface Column {
  professional: string;
  /** Nulo na folga e no feriado. */
  shift: { startMinute: number; endMinute: number } | null;
  break: { startMinute: number; endMinute: number } | null;
  visits: Visit[];
}

/** O que a conversa já sabe sobre o que a pessoa quer. */
export interface Understood {
  goal: "book" | "reschedule" | "cancel" | null;
  service: string | null;
  /** "tanto faz" quando a pessoa não escolheu ninguém. */
  professional: string | null;
  date: string | null;
  time: string | null;
}

/** Uma frase que pedia horário, e o que a leitura tirou dela. Nulo é o que ela não dizia. */
export interface TimeRequest {
  said: string;
  service: string | null;
  professional: string | null;
  date: string | null;
  time: string | null;
}

/** Um horário que ainda depende de um "sim": marcar, mudar, cancelar ou só dizer que vem. */
export interface Asked {
  kind: "book" | "reschedule" | "cancel" | "attendance";
  date: string;
  professional: string;
  service: string;
  startMinute: number;
  endMinute: number;
}

export interface Waiting {
  reason: HandoffReason;
  /** Saúde e segurança passam na frente das outras conversas. */
  isUrgent: boolean;
  /** O que a IA responderia. Só sai se alguém da equipe mandar. */
  draft: string | null;
}

export interface FreeTime {
  date: string;
  /** HH:MM. */
  time: string;
}

interface AppointmentRow {
  id: string;
  professionalId: string;
  customerId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
}

const OCCUPYING = ["pending_confirmation", "confirmed", "completed"];
const MOST_EVENTS = 500;
const ANYONE = "tanto faz";
/** A leitura diz "qualquer" quando tanto faz quem atende. */
const spoken = (professional: string | null) =>
  professional === "qualquer" ? ANYONE : professional;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** Minutos desde a meia-noite da data, na hora do negócio. */
const minuteOn = (date: string, instant: Date): number =>
  Math.round((instant.getTime() - instantAt(date, 0, TIMEZONE).getTime()) / MINUTE_MS);

/** O AgendaIA inteiro, de receber a mensagem a responder, dentro da página. */
export class Demo {
  private readonly db: MemoryDb;
  private readonly business: BusinessIds;
  private readonly handlers = createHandlers(
    createInterpreter({ provider: this.overhear(reader), model: "regras", promptVersion: "v1" }),
  );
  private request: TimeRequest | null = null;
  private draft: string | null = null;
  /** Quanto o relógio da demonstração já foi adiantado. */
  private ahead = 0;
  private lastTick = 0;
  private sent = 0;

  constructor(private readonly clock: () => Date = () => new Date()) {
    this.db = new MemoryDb(() => this.now());
    this.business = createBusiness(this.db, this.today());
  }

  /** A hora da demonstração. Nunca repete: a ordem das mensagens depende dela. */
  now(): Date {
    this.lastTick = Math.max(this.lastTick + 1, this.clock().getTime() + this.ahead);
    return new Date(this.lastTick);
  }

  today(): string {
    return localDate(this.now(), TIMEZONE);
  }

  /** Quem lê, guardando a última frase que pedia um horário. */
  private overhear({ name, interpret }: AiProvider): AiProvider {
    return {
      name,
      interpret: async (request, signal) => {
        const raw = await interpret(request, signal);
        const { intent, entities } = JSON.parse(raw.text ?? "") as Interpretation;
        if (intent === "book" || intent === "ask_availability") {
          const { service_name: service, professional_name: professional, date, time } = entities;
          const said = request.context.messages.join("\n");
          this.request = { said, service, professional: spoken(professional), date, time };
        }
        return raw;
      },
    };
  }

  /** Quem visita escreveu. Volta quando o que havia a responder já foi respondido. */
  say(text: string): Promise<void> {
    return using(this.db, async () => {
      const { tenantId, channelId } = this.business;
      this.sent += 1;
      const message = {
        ...{ externalId: `visitante-${this.sent}`, quotedId: null, profileName: "Você", text },
        ...{ from: { phone: VISITOR_PHONE, whatsappUserId: null }, sentAt: this.now() },
      };
      await receiveMessage({ id: channelId, tenantId }, message, this.now());
      await this.emptyQueue();
    });
  }

  /** O que o worker faz: atende a fila, um evento por vez, até não haver nada vencido. */
  work(): Promise<void> {
    return using(this.db, () => this.emptyQueue());
  }

  private async emptyQueue(): Promise<void> {
    // Uma mensagem gera poucos eventos. Sem limite, um que não sai da fila travaria a página.
    for (let turn = 0; turn < MOST_EVENTS; turn += 1) {
      const now = this.now();
      const [next] = this.queue().filter(({ availableAt }) => availableAt <= now);
      if (!next) return this.readDraft();
      const { id, tenantId } = next;
      await processEvent({ id, tenantId }, { handlers: this.handlers, clock: () => this.now() });
      const failure = takeLastError();
      if (failure) throw new Error(`O evento ${next.type} falhou.`, { cause: failure });
    }
    throw new Error("A fila da demonstração não esvazia.");
  }

  /** A sugestão que a equipe veria agora. Quem diz se ela ainda serve é o produto. */
  private async readDraft(): Promise<void> {
    const { tenantId } = this.business;
    const id = this.conversation()?.id as string | undefined;
    const draft = id && (await withTenant(tenantId, (db) => findDraft(db, tenantId, id)));
    this.draft = draft ? draft.text : null;
  }

  private queue() {
    const events = this.db.rows("outboxEvent") as unknown as QueuedEvent[];
    return events
      .filter(({ status }) => status === "pending")
      .sort((a, b) => a.availableAt.getTime() - b.availableAt.getTime() || a.sequence - b.sequence);
  }

  /** Quando sai o próximo lembrete de quem visita, ou nulo se não há nenhum marcado. */
  nextReminder(): Date | null {
    const scheduled = this.db.rows("reminder").filter(({ status }) => status === "scheduled");
    const due = new Set(scheduled.map(({ id }) => id));
    const event = this.queue().find(
      ({ type, payload }) => type === "reminder.due" && due.has(payload.reminderId),
    );
    return event?.availableAt ?? null;
  }

  /** Adianta o relógio até o próximo lembrete sair. */
  async skipToReminder(): Promise<void> {
    const due = this.nextReminder();
    if (!due) return;
    this.ahead = Math.max(this.ahead, due.getTime() - this.clock().getTime() + 1_000);
    await this.work();
  }

  lines(): Line[] {
    const shown = this.db
      .rows("message")
      .filter(({ status }) => status !== "draft" && status !== "discarded");
    return shown.map(({ id, direction, body, createdAt }) => ({
      id: id as string,
      from: direction === "inbound" ? "visitor" : "business",
      text: (body as string | null) ?? "",
      at: createdAt as Date,
    }));
  }

  private conversation() {
    return this.db.rows("conversation").find(({ status }) => status !== "closed");
  }

  /** Por que a conversa espera a equipe, ou nulo se quem responde é o robô. */
  waiting(): Waiting | null {
    const conversation = this.conversation();
    if (conversation?.status !== "waiting_human") return null;
    const handedOver = this.db.rows("auditLog").findLast(({ action }) => action === "handed_over");
    const { reason } = handedOver?.after as { reason: HandoffReason };
    return { reason, isUrgent: conversation.priority === "alta", draft: this.draft };
  }

  /** Quem visita respondeu PARAR: lembrete não sai mais para ele. */
  isOptedOut(): boolean {
    return Boolean(this.visitor()?.optedOutAt);
  }

  private nameOf(table: "service" | "professional" | "customer", id: string | undefined) {
    return (this.db.rows(table).find((row) => row.id === id)?.name as string | null) ?? null;
  }

  understood(): Understood {
    const { plan } = readState(this.conversation()?.state);
    const professionalId = plan?.professionalId;
    return {
      goal: plan?.goal ?? null,
      service: this.nameOf("service", plan?.serviceId),
      professional: professionalId === null ? ANYONE : this.nameOf("professional", professionalId),
      date: plan?.date ?? null,
      time: plan?.time ?? null,
    };
  }

  /** A última frase que pedia um horário. As outras leituras não mudam isto. */
  lastRequest(): TimeRequest | null {
    return this.request;
  }

  /** A pergunta de sim ou não que está aberta, ou nulo. */
  asked(): Asked | null {
    const { pending } = readState(this.conversation()?.state);
    if (!pending || pending.kind === "offer" || pending.expiresAt <= this.now()) return null;
    const current =
      pending.kind === "book"
        ? undefined
        : this.appointments().find(({ id }) => id === pending.appointmentId);
    const serviceId = pending.kind === "book" ? pending.serviceId : current?.serviceId;
    const moves = pending.kind === "book" || pending.kind === "reschedule";
    const { startsAt, professionalId } = moves ? pending : (current ?? {});
    const service = this.db.rows("service").find(({ id }) => id === serviceId);
    if (!startsAt || !service) return null;
    const date = localDate(startsAt, TIMEZONE);
    const startMinute = minuteOn(date, startsAt);
    return {
      kind: pending.kind,
      date,
      professional: this.nameOf("professional", professionalId) ?? "",
      service: service.name as string,
      startMinute,
      endMinute: startMinute + (service.durationMinutes as number),
    };
  }

  /** Quantas mensagens as palavras-chave não resolveram sozinhas: no produto, foram à IA. */
  readings(): number {
    return this.db.rows("aiRun").length;
  }

  /** Os horários de quem visita que ainda vão acontecer. */
  visitorAppointments(): { id: string; startsAt: Date; date: string; status: string }[] {
    const now = this.now();
    return this.appointments()
      .filter(({ customerId, startsAt }) => customerId === this.visitorId() && startsAt > now)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map(({ id, startsAt, status }) => {
        return { id, startsAt, status, date: localDate(startsAt, TIMEZONE) };
      });
  }

  private visitor() {
    return this.db.rows("customer").find(({ phone }) => phone === VISITOR_PHONE);
  }
  private visitorId(): unknown {
    return this.visitor()?.id;
  }

  private appointments(): AppointmentRow[] {
    const rows = this.db.rows("appointment") as unknown as AppointmentRow[];
    return rows.filter(({ status }) => OCCUPYING.includes(status));
  }

  isClosed(date: string): boolean {
    return this.db
      .rows("businessClosure")
      .some((closure) => (closure.date as Date).toISOString().slice(0, 10) === date);
  }

  /** O primeiro horário livre em hora cheia, a partir de `from` e nunca antes de `earliest`. */
  async freeTime(
    serviceName: string,
    { from = addDaysToDate(this.today(), 1), earliest = "10:00" } = {},
  ): Promise<FreeTime> {
    const service = this.db.rows("service").find(({ name }) => name === serviceName);
    const query = {
      ...{ serviceId: service?.id as string, professionalId: null, bookedBy: "customer" as const },
      ...{ from, to: addDaysToDate(from, 6) },
    };
    const openings = await using(this.db, () =>
      searchOpenings(this.business.tenantId, query, this.now()),
    );
    const times = openings.map(({ startsAt }) => ({
      date: localDate(startsAt, TIMEZONE),
      time: formatTime(startsAt, TIMEZONE),
    }));
    const onTheHour = times.filter(({ time }) => time.endsWith(":00") && time >= earliest);
    const [free] = [...onTheHour, ...times];
    if (!free) throw new Error("A agenda da demonstração está cheia.");
    return free;
  }

  /** O próximo dia, a partir de `from`, em que o negócio abre. */
  openDayFrom(from: string): string {
    let date = from;
    while (this.isClosed(date)) date = addDaysToDate(date, 1);
    return date;
  }

  /** A folha do dia, com uma coluna por profissional. */
  sheet(date: string): Column[] {
    const weekday = weekdayOf(date);
    const intervalOf = (table: "professionalShift" | "professionalBreak", id: unknown) => {
      if (this.isClosed(date)) return null;
      const rows = this.db.rows(table) as unknown as (Interval & { professionalId: string })[];
      const found = rows.find((row) => row.professionalId === id && row.weekday === weekday);
      return found ? { startMinute: found.startMinute, endMinute: found.endMinute } : null;
    };
    const visitorId = this.visitorId();
    return this.db.rows("professional").map(({ id, name }) => ({
      professional: name as string,
      shift: intervalOf("professionalShift", id),
      break: intervalOf("professionalBreak", id),
      visits: this.appointments()
        .filter(({ professionalId }) => professionalId === id)
        .map((visit) => ({
          id: visit.id,
          startMinute: minuteOn(date, visit.startsAt),
          endMinute: minuteOn(date, visit.endsAt),
          service: this.nameOf("service", visit.serviceId) ?? "",
          customer: this.nameOf("customer", visit.customerId) ?? "",
          isVisitor: visit.customerId === visitorId,
          isUnconfirmed: visit.status === "pending_confirmation",
        }))
        .filter(({ startMinute }) => startMinute >= 0 && startMinute < DAY_MINUTES)
        .sort((a, b) => a.startMinute - b.startMinute),
    }));
  }
}

interface Interval {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

interface QueuedEvent {
  id: string;
  tenantId: string;
  type: string;
  status: string;
  sequence: number;
  availableAt: Date;
  payload: { reminderId?: string };
}
