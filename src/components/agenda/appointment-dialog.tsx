"use client";

import Link from "next/link";
import { useState } from "react";
import * as z from "zod/mini";
import { appointmentStatus, instant } from "@/components/api/schemas";
import { useApiData } from "@/components/api/use-api-data";
import { useRequest } from "@/components/api/use-request";
import { SelectField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { useAnnounce } from "@/components/panel/notices";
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
    }),
  }),
});

type Details = z.infer<typeof detailsSchema>["appointment"];

const SOURCE_LABELS: Record<AppointmentSource, string> = {
  panel: "Pelo painel",
  public_page: "Pela página pública",
  whatsapp: "Pelo WhatsApp",
};

const NOTIFIED = "Se houver telefone no cadastro, o cliente recebe um aviso pelo WhatsApp.";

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
}

/** Um agendamento de perto, e o que dá para fazer com ele agora. */
export function AppointmentDialog({ id, setup, onClose }: AppointmentDialogProps) {
  const [step, setStep] = useState<Step>("details");
  const { data, failure, retry } = useApiData(`/api/appointments/${id}`, detailsSchema);
  const appointment = data?.appointment;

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
        <AppointmentDetails {...{ appointment, setup, onClose }} goTo={setStep} />
      ) : step === "move" ? (
        <MoveForm {...{ appointment, setup, onClose }} />
      ) : step === "cancel" ? (
        <CancelForm {...{ appointment, setup, onClose }} goBack={() => setStep("details")} />
      ) : (
        <FinishForm {...{ appointment, setup, onClose }} />
      )}
    </Dialog>
  );
}

interface StepProps {
  appointment: Details;
  setup: AgendaSetup;
  onClose: () => void;
}

const nameOf = ({ customer }: Details): string => customer.name ?? "Cliente sem nome";

function AppointmentDetails({
  appointment,
  setup,
  onClose,
  goTo,
}: StepProps & { goTo: (step: Step) => void }) {
  const { timezone, seesCustomers } = setup;
  const { id, status, startsAt, endsAt, customer, service, professional } = appointment;
  const announce = useAnnounce();
  const request = useRequest();
  const now = useNow();
  const hasStarted = startsAt <= now;

  const settle = (action: "confirm" | "complete" | "no-show", done: string) =>
    request.send({
      method: "POST",
      url: `/api/appointments/${id}/${action}`,
      body: action === "complete" ? { endedAt: null } : undefined,
      onDone: () => {
        announce(done);
        onClose();
      },
    });
  // Ainda dentro do horário, quem terminou antes pode liberar o que sobrou.
  const complete = () =>
    endsAt > now ? goTo("finish") : settle("complete", "Atendimento concluído.");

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
              <Link
                href={`/painel/clientes/${customer.id}`}
                className="underline underline-offset-4"
              >
                Ver o cadastro
              </Link>
            </dd>
          </>
        )}
      </dl>
      <FailureNotice problem={request.problem} />
      {canChange(setup, professional.id) && (
        <div className="flex flex-wrap gap-2">
          {status === "pending_confirmation" && (
            <PendingButton
              pending={request.isPending}
              pendingLabel="Confirmando…"
              onClick={() => settle("confirm", `Presença confirmada: ${nameOf(appointment)}.`)}
            >
              Confirmar presença
            </PendingButton>
          )}
          {hasStarted && status !== "completed" && status !== "cancelled" && (
            <PendingButton
              variant={status === "confirmed" ? "default" : "outline"}
              pending={request.isPending}
              pendingLabel="Salvando…"
              onClick={complete}
            >
              Concluir
            </PendingButton>
          )}
          {hasStarted && status !== "no_show" && status !== "cancelled" && (
            <PendingButton
              variant="outline"
              pending={request.isPending}
              pendingLabel="Salvando…"
              onClick={() => settle("no-show", `Falta registrada: ${nameOf(appointment)}.`)}
            >
              Marcar falta
            </PendingButton>
          )}
          {status === "completed" && (
            <Button variant="outline" onClick={() => goTo("finish")}>
              Terminou antes
            </Button>
          )}
          {isUpcoming(status) && (
            <>
              <Button variant="outline" onClick={() => goTo("move")}>
                Remarcar
              </Button>
              <Button variant="outline" onClick={() => goTo("cancel")}>
                Cancelar horário
              </Button>
            </>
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

function MoveForm({ appointment, setup, onClose }: StepProps) {
  const { id, startsAt, service, professional } = appointment;
  const { timezone, professionals, services, today } = setup;
  const announce = useAnnounce();
  const request = useRequest();
  const { alternatives, remember } = useAlternatives();
  const [professionalId, setProfessionalId] = useState(professional.id);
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
      onDone: () => {
        announce(`Horário remarcado para ${formatDayAndTime(newStart, timezone)}.`);
        onClose();
      },
    });
  };

  return (
    <Form request={request} onSubmit={move}>
      <p className="text-pretty">
        Horário atual de {nameOf(appointment)}: {formatDayAndTime(startsAt, timezone)}.{" "}
        <span className="text-muted-foreground">{NOTIFIED}</span>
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
  onClose,
  goBack,
}: StepProps & { goBack: () => void }) {
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  const cancel = () =>
    send({
      method: "POST",
      url: `/api/appointments/${appointment.id}/cancel`,
      onDone: () => {
        announce(`Horário cancelado: ${nameOf(appointment)}.`);
        onClose();
      },
    });
  return (
    <div className="grid gap-5">
      <p className="text-pretty">
        {nameOf(appointment)}, {appointment.service.name},{" "}
        {formatDayAndTime(appointment.startsAt, timezone)}. O horário volta a ficar livre.{" "}
        <span className="text-muted-foreground">{NOTIFIED}</span>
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

function FinishForm({ appointment, setup: { timezone }, onClose }: StepProps) {
  const { id, startsAt, endsAt } = appointment;
  const announce = useAnnounce();
  const request = useRequest();
  const now = useNow();
  const { date, time: initial } = draftOf(endsAt < now ? endsAt : now, timezone);
  const [time, setTime] = useState(initial);

  const finish = () => {
    const endedAt = instantOf({ date, time }, timezone);
    if (!endedAt) {
      request.refuse({ endedAt: "Informe a hora." });
      return;
    }
    request.send({
      method: "POST",
      url: `/api/appointments/${id}/complete`,
      body: { endedAt },
      onDone: () => {
        announce("Atendimento concluído.");
        onClose();
      },
    });
  };

  return (
    <Form request={request} onSubmit={finish}>
      <p className="text-pretty">
        Estava marcado das {formatTime(startsAt, timezone)} às {formatTime(endsAt, timezone)}. O que
        sobrar volta a ficar livre na agenda.
      </p>
      <TextField
        label="Terminou às"
        name="endedAt"
        type="time"
        value={time}
        onChange={(event) => setTime(event.target.value)}
        className="max-w-48"
      />
      <SubmitRow request={request} label="Concluir">
        {endsAt > now && (
          <Button
            variant="outline"
            onClick={() =>
              request.send({
                method: "POST",
                url: `/api/appointments/${id}/complete`,
                body: { endedAt: null },
                onDone: () => {
                  announce("Atendimento concluído.");
                  onClose();
                },
              })
            }
          >
            Manter até {formatTime(endsAt, timezone)}
          </Button>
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
