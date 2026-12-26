"use client";

import Link from "next/link";
import { useState } from "react";
import * as z from "zod/mini";
import { appointmentStatus, instant } from "@/components/api/schemas";
import { useApiData } from "@/components/api/use-api-data";
import { useRequest } from "@/components/api/use-request";
import { SelectField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { AppointmentSource } from "@/generated/prisma/enums";
import { formatDay, formatDayAndTime, formatPhone, formatPrice, formatTime } from "@/lib/format";
import { canChange, type AgendaSetup } from "./setup";
import { draftOf, instantOf, SlotFields, useAlternatives, type SlotDraft } from "./slot-fields";
import { isUpcoming, StatusLabel } from "./status";

const named = z.object({ id: z.string(), name: z.string() });

const detailsSchema = z.object({
  appointment: z.object({
    id: z.string(),
    status: appointmentStatus,
    startsAt: instant,
    endsAt: instant,
    priceCents: z.number(),
    service: named,
    professional: named,
    source: z.string(),
    customer: z.object({
      id: z.string(),
      name: z.nullable(z.string()),
      phone: z.nullable(z.string()),
      wasErased: z.boolean(),
    }),
    canNotify: z.boolean(),
  }),
});

type Details = z.infer<typeof detailsSchema>["appointment"];

const SOURCE_LABELS: Record<AppointmentSource, string> = {
  panel: "Pelo painel",
  public_page: "Pela página pública",
  whatsapp: "Pelo WhatsApp",
};

type Step = "details" | "move" | "cancel" | "finish";

const TITLES: Record<Step, string> = {
  details: "Agendamento",
  move: "Remarcar",
  cancel: "Cancelar o horário?",
  finish: "Quando terminou?",
};

interface AppointmentDialogProps {
  id: string;
  setup: AgendaSetup;
  onClose: () => void;
  /** O horário foi remarcado, cancelado ou encerrado. Vem antes de fechar. */
  onSettled?: () => void;
}

/** Um agendamento de perto, e o que dá para fazer com ele agora. */
export function AppointmentDialog({ id, setup, onClose, onSettled }: AppointmentDialogProps) {
  const announce = useAnnounce();
  const [step, setStep] = useState<Step>("details");
  const { data, failure, retry } = useApiData(`/api/appointments/${id}`, detailsSchema);
  const appointment = data?.appointment;
  const finish = (notice: string) => {
    announce(notice);
    onClose();
  };
  const settle = (notice: string) => {
    onSettled?.();
    finish(notice);
  };

  return (
    <Dialog title={TITLES[step]} onClose={onClose}>
      {failure ? (
        <div role="alert" className="grid justify-items-start gap-4">
          <p>{failure.message}</p>
          <Button variant="outline" onClick={retry}>
            Tentar de novo
          </Button>
        </div>
      ) : !appointment ? (
        <DetailsSkeleton />
      ) : step === "details" ? (
        <AppointmentDetails {...{ appointment, setup, settle }} confirm={finish} goTo={setStep} />
      ) : step === "move" ? (
        <MoveForm {...{ appointment, setup, settle }} />
      ) : step === "cancel" ? (
        <CancelForm {...{ appointment, setup, settle }} goBack={() => setStep("details")} />
      ) : (
        <FinishForm {...{ appointment, setup, settle }} />
      )}
    </Dialog>
  );
}

interface StepProps {
  appointment: Details;
  setup: AgendaSetup;
  /** Deu certo: fecha e diz o que aconteceu. */
  settle: (notice: string) => void;
}

/** Se o cliente fica sabendo sozinho, ou se alguém precisa falar com ele. */
const NoticeNote = ({ isSent }: { isSent: boolean }) => (
  <span className="text-muted-foreground">
    {isSent
      ? "O cliente recebe um aviso pelo WhatsApp."
      : "O cliente não recebe aviso: fale com ele."}
  </span>
);

const nameOf = ({ customer }: Details): string => customer.name ?? "Cliente sem nome";

interface DetailsProps extends StepProps {
  confirm: (notice: string) => void;
  goTo: (step: Step) => void;
}

function AppointmentDetails({ appointment, setup, settle, confirm, goTo }: DetailsProps) {
  const { timezone, seesCustomers } = setup;
  const { id, status, startsAt, endsAt, customer, service, professional } = appointment;
  const { send, progressOf, problem } = useRequest();
  const now = useNow();
  const hasStarted = startsAt <= now;

  const mark = (action: "confirm" | "complete" | "no-show", onDone: () => void) =>
    send({
      action,
      method: "POST",
      url: `/api/appointments/${id}/${action}`,
      body: action === "complete" ? { endedAt: null } : undefined,
      onDone,
    });
  // Ainda dentro do horário, quem terminou antes pode liberar o que sobrou.
  const complete = () =>
    endsAt > now ? goTo("finish") : mark("complete", () => settle(COMPLETED));

  return (
    <div className="grid gap-5">
      <div>
        <p className="text-xl font-bold wrap-anywhere">{nameOf(appointment)}</p>
        <p>
          {formatDay(startsAt, timezone)}, das {formatTime(startsAt, timezone)} às{" "}
          {formatTime(endsAt, timezone)}
        </p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 wrap-anywhere [&>dt]:text-muted-foreground">
        <dt>Situação</dt>
        <dd>
          <StatusLabel status={status} />
        </dd>
        <dt>Serviço</dt>
        <dd>
          {service.name}, {formatPrice(appointment.priceCents)}
        </dd>
        <dt>Profissional</dt>
        <dd>{professional.name}</dd>
        {customer.phone && (
          <>
            <dt>Telefone</dt>
            <dd>
              <a href={`tel:${customer.phone}`} className="underline underline-offset-4">
                {formatPhone(customer.phone)}
              </a>
            </dd>
          </>
        )}
        <dt>Marcado</dt>
        <dd>{SOURCE_LABELS[appointment.source as AppointmentSource]}</dd>
        {seesCustomers && (
          <>
            <dt>Cliente</dt>
            <dd>
              {customer.wasErased ? (
                "Dados apagados"
              ) : (
                <Link
                  href={`/painel/clientes/${customer.id}`}
                  className="underline underline-offset-4"
                >
                  Ver o cadastro
                </Link>
              )}
            </dd>
          </>
        )}
      </dl>
      <FailureNotice problem={problem} />
      {canChange(setup, professional.id) && (
        <div className="flex flex-wrap gap-2">
          {status === "pending_confirmation" && (
            <PendingButton
              {...progressOf("confirm")}
              pendingLabel="Confirmando…"
              onClick={() =>
                mark("confirm", () => confirm(`Presença confirmada: ${nameOf(appointment)}.`))
              }
            >
              Confirmar presença
            </PendingButton>
          )}
          {hasStarted && status !== "completed" && status !== "cancelled" && (
            <PendingButton
              variant={status === "confirmed" ? "default" : "outline"}
              {...progressOf("complete")}
              pendingLabel="Salvando…"
              onClick={complete}
            >
              Concluir
            </PendingButton>
          )}
          {hasStarted && status !== "no_show" && status !== "cancelled" && (
            <PendingButton
              variant="outline"
              {...progressOf("no-show")}
              pendingLabel="Salvando…"
              onClick={() =>
                mark("no-show", () => settle(`Falta registrada: ${nameOf(appointment)}.`))
              }
            >
              Marcar falta
            </PendingButton>
          )}
          {status === "completed" && (
            <Button variant="outline" onClick={() => goTo("finish")}>
              Mudar a hora do fim
            </Button>
          )}
          {isUpcoming(status) && !customer.wasErased && (
            <Button variant="outline" onClick={() => goTo("move")}>
              Remarcar
            </Button>
          )}
          {isUpcoming(status) && (
            <Button variant="outline" onClick={() => goTo("cancel")}>
              Cancelar horário
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** O relógio de quando o diálogo abriu: basta para saber o que oferecer. */
function useNow(): Date {
  const [now] = useState(() => new Date());
  return now;
}

function MoveForm({ appointment, setup, settle }: StepProps) {
  const { id, startsAt, service, professional } = appointment;
  const { timezone, professionals, services, today } = setup;
  const request = useRequest();
  const [professionalId, setProfessionalId] = useState(professional.id);
  const { alternatives, remember } = useAlternatives(professionalId);
  const [slot, setSlot] = useState<SlotDraft>(() => {
    const current = draftOf(startsAt, timezone);
    return { date: current.date < today ? today : current.date, time: "" };
  });

  const performers = services.find(({ id }) => id === service.id)?.professionalIds ?? [];
  const team = professionals.filter(
    (each) => performers.includes(each.id) && each.id !== professional.id,
  );

  const move = () => {
    const newStart = instantOf(slot, timezone);
    if (!newStart) {
      request.refuse({ startsAt: "Escolha o dia e a hora." });
      return;
    }
    request.send({
      method: "POST",
      url: `/api/appointments/${id}/reschedule`,
      body: { startsAt: newStart, professionalId },
      onFailure: remember,
      onDone: () => settle(`Horário remarcado para ${formatDayAndTime(newStart, timezone)}.`),
    });
  };

  return (
    <Form request={request} onSubmit={move}>
      <p className="text-pretty">
        Horário atual de {nameOf(appointment)}: {formatDayAndTime(startsAt, timezone)}.{" "}
        <NoticeNote isSent={appointment.canNotify} />
      </p>
      {team.length > 0 && (
        <SelectField
          label="Profissional"
          name="professionalId"
          value={professionalId}
          onChange={(event) => setProfessionalId(event.target.value)}
        >
          {[professional, ...team].map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectField>
      )}
      <SlotFields
        value={slot}
        onChange={setSlot}
        timezone={timezone}
        alternatives={alternatives}
        openingsUrl={(span) =>
          `/api/appointments/${id}/openings?${new URLSearchParams({ ...span, professionalId })}`
        }
      />
      <SubmitRow request={request} label="Remarcar" pendingLabel="Remarcando…" />
    </Form>
  );
}

function CancelForm({
  appointment,
  setup: { timezone },
  settle,
  goBack,
}: StepProps & { goBack: () => void }) {
  const { send, isPending, problem } = useRequest();
  const now = useNow();
  const cancel = () =>
    send({
      method: "POST",
      url: `/api/appointments/${appointment.id}/cancel`,
      onDone: () => settle(`Horário cancelado: ${nameOf(appointment)}.`),
    });
  return (
    <div className="grid gap-5">
      <p className="text-pretty">
        {nameOf(appointment)}, {appointment.service.name},{" "}
        {formatDayAndTime(appointment.startsAt, timezone)}. O horário volta a ficar livre.{" "}
        {/* De um horário que já começou, ninguém é avisado. */}
        <NoticeNote isSent={appointment.canNotify && appointment.startsAt > now} />
      </p>
      <FailureNotice problem={problem} />
      <div className="flex flex-wrap gap-3">
        <PendingButton
          variant="destructive"
          pending={isPending}
          pendingLabel="Cancelando…"
          onClick={cancel}
        >
          Cancelar horário
        </PendingButton>
        <Button variant="outline" onClick={goBack}>
          Voltar
        </Button>
      </div>
    </div>
  );
}

const COMPLETED = "Atendimento concluído.";

function FinishForm({ appointment, setup: { timezone }, settle }: StepProps) {
  const { id, status, startsAt, endsAt } = appointment;
  const wasCompleted = status === "completed";
  const request = useRequest();
  const now = useNow();
  const { date, time: initial } = draftOf(endsAt < now ? endsAt : now, timezone);
  const [time, setTime] = useState(initial);

  const complete = (endedAt: Date | null, action?: string) =>
    request.send({
      action,
      method: "POST",
      url: `/api/appointments/${id}/complete`,
      body: { endedAt },
      onDone: () => settle(wasCompleted ? "Hora do fim corrigida." : COMPLETED),
    });
  const finish = () => {
    const endedAt = instantOf({ date, time }, timezone);
    if (endedAt) complete(endedAt);
    else request.refuse({ endedAt: "Informe a hora." });
  };

  return (
    <Form request={request} onSubmit={finish}>
      <p className="text-pretty">
        {wasCompleted ? "Está registrado" : "Estava marcado"} das {formatTime(startsAt, timezone)}{" "}
        às {formatTime(endsAt, timezone)}. O que sobrar volta a ficar livre na agenda.
      </p>
      <TextField
        label="Terminou às"
        name="endedAt"
        type="time"
        value={time}
        onChange={(event) => setTime(event.target.value)}
        className="max-w-48"
      />
      <SubmitRow request={request} label={wasCompleted ? "Salvar" : "Concluir"}>
        {endsAt > now && !wasCompleted && (
          <PendingButton
            variant="outline"
            {...request.progressOf("keep")}
            pendingLabel="Salvando…"
            onClick={() => complete(null, "keep")}
          >
            Manter até {formatTime(endsAt, timezone)}
          </PendingButton>
        )}
      </SubmitRow>
    </Form>
  );
}

const DetailsSkeleton = () => (
  <div className="grid gap-4">
    <p className="sr-only">Carregando o agendamento…</p>
    <Skeleton className="h-6 w-40" />
    <Skeleton className="h-4 w-64 max-w-full" />
    <Skeleton className="h-4 w-52" />
    <Skeleton className="h-4 w-44" />
    <Skeleton className="h-12 w-full" />
  </div>
);
