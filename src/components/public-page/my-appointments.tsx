"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { Opening } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useDialog } from "@/components/use-dialog";
import { useLostFocus } from "@/components/use-lost-focus";
import { formatDay, formatDayAndTime, formatPhone, formatPrice, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { DayTimePicker } from "./day-time-picker";
import { PhoneCheck } from "./phone-check";
import { PhoneLink } from "./phone-link";
import type { PublicSetup } from "./setup";
import { isVisitOver, useLeave } from "./visit";

export interface MyAppointment {
  id: string;
  startsAt: Date;
  priceCents: number;
  service: { name: string };
  professional: { name: string };
  /** Se ainda está no prazo do negócio. Quem decide de verdade é o servidor. */
  canMove: boolean;
  canCancel: boolean;
  maxAdvanceDays: number;
}

type Action = "move" | "cancel";

/** O que a pessoa tem marcado, e o que ela resolve sem ligar para ninguém. */
export function MyAppointments({
  appointments,
  ...setup
}: PublicSetup & { appointments: MyAppointment[] }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Confirmado o celular, o campo do código sai; cancelado um horário, sai a linha dele.
  const region = useLostFocus(() => title.current);
  return (
    <div {...region}>
      <h1 ref={title} tabIndex={-1} className="text-2xl font-bold">
        Seus horários
      </h1>
      {setup.visitorPhone === null ? (
        <>
          <p className="mt-2 mb-6 max-w-prose text-pretty">
            Confirme seu celular para ver, mudar ou cancelar o que você marcou.
          </p>
          <PhoneCheck {...setup} />
        </>
      ) : (
        <Upcoming appointments={appointments} setup={setup} phone={setup.visitorPhone} />
      )}
    </div>
  );
}

interface UpcomingProps {
  appointments: MyAppointment[];
  setup: PublicSetup;
  phone: string;
}

function Upcoming({ appointments, setup, phone }: UpcomingProps) {
  const { slug, business } = setup;
  const { leave, problem } = useLeave(slug, { startsOver: true });
  const { current, open, close } = useDialog<{ id: string; action: Action }>();
  const chosen = appointments.find(({ id }) => id === current?.id);

  return (
    <>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <p>Marcados com o celular {formatPhone(phone)}.</p>
        <Button
          variant="ghost"
          size="sm"
          className="-mx-2 px-2 underline underline-offset-4"
          onClick={leave}
        >
          Não é você?
        </Button>
      </div>
      <FailureNotice problem={problem} className="mt-2" />
      {appointments.length === 0 ? (
        <div className="mt-6 grid justify-items-start gap-4">
          <p>Nenhum horário marcado daqui para a frente.</p>
          <Button asChild>
            <Link href={`/agendar/${slug}`}>Marcar horário</Link>
          </Button>
        </div>
      ) : (
        <ul className="mt-4 divide-y border-y">
          {appointments.map((appointment) => (
            <li key={appointment.id}>
              <AppointmentRow
                appointment={appointment}
                business={business}
                onAct={(action) => open({ id: appointment.id, action })}
              />
            </li>
          ))}
        </ul>
      )}
      {chosen && current?.action === "move" && (
        <MoveDialog appointment={chosen} setup={setup} onClose={close} />
      )}
      {chosen && current?.action === "cancel" && (
        <CancelDialog appointment={chosen} setup={setup} onClose={close} />
      )}
    </>
  );
}

const summarize = ({ service, professional, priceCents }: MyAppointment): string =>
  `${service.name} com ${professional.name}, ${formatPrice(priceCents)}`;

interface AppointmentRowProps {
  appointment: MyAppointment;
  business: PublicSetup["business"];
  onAct: (action: Action) => void;
}

function AppointmentRow({ appointment, business, onAct }: AppointmentRowProps) {
  const { startsAt, canMove, canCancel } = appointment;
  const { timezone, phone } = business;
  const when = formatDayAndTime(startsAt, timezone);
  const closed = [!canMove && "mudar", !canCancel && "cancelar"].filter(Boolean).join(" ou ");
  return (
    <div className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0 wrap-anywhere">
        <p className="text-lg font-bold">
          {formatDay(startsAt, timezone)}, às {formatTime(startsAt, timezone)}
        </p>
        <p>{summarize(appointment)}</p>
        {closed && (
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            O prazo para {closed} por aqui já passou. Fale com o estabelecimento
            {phone ? (
              <>
                : <PhoneLink phone={phone} />.
              </>
            ) : (
              "."
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {canMove && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Mudar horário: ${when}`}
            onClick={() => onAct("move")}
          >
            Mudar horário
          </Button>
        )}
        {canCancel && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Cancelar: ${when}`}
            onClick={() => onAct("cancel")}
          >
            Cancelar
          </Button>
        )}
      </div>
    </div>
  );
}

interface ActionDialogProps {
  appointment: MyAppointment;
  setup: PublicSetup;
  onClose: () => void;
}

/** Escolhe e só depois confirma: nada muda na agenda sem a pessoa ver de quando para quando. */
function MoveDialog({ appointment, setup, onClose }: ActionDialogProps) {
  const { id, startsAt, maxAdvanceDays } = appointment;
  const { slug, today, business } = setup;
  const { timezone } = business;
  const url = `/api/public/${slug}/appointments/${id}`;
  const announce = useAnnounce();
  const { send, isPending, problem, forget } = useRequest();
  const [chosen, setChosen] = useState<Opening | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!chosen) {
    return (
      <Dialog title="Mudar horário" onClose={onClose} className="max-w-xl">
        {notice && (
          <p role="alert" className="mb-4 text-pretty text-destructive">
            {notice}
          </p>
        )}
        <DayTimePicker
          key={today}
          slug={slug}
          openingsUrl={(span) => `${url}/openings?${new URLSearchParams(span)}`}
          timezone={timezone}
          today={today}
          initialDate={localDate(startsAt, timezone)}
          maxAdvanceDays={maxAdvanceDays}
          current={startsAt}
          onChoose={(opening) => {
            setNotice(null);
            setChosen(opening);
          }}
        />
      </Dialog>
    );
  }

  const chooseAgain = (message: string | null) => {
    forget();
    setNotice(message);
    setChosen(null);
  };
  const move = () =>
    send({
      method: "POST",
      url: `${url}/reschedule`,
      body: { startsAt: chosen.startsAt },
      onDone: () => {
        announce(`Horário mudado para ${formatDayAndTime(chosen.startsAt, timezone)}.`);
        onClose();
      },
      onFailure: (failure) => {
        if (isVisitOver(failure)) {
          onClose();
          return true;
        }
        if (failure.code !== "slot_unavailable") return false;
        chooseAgain(`${failure.message} Escolha outro.`);
        return true;
      },
    });

  return (
    <Dialog title="Mudar para este horário?" onClose={onClose} className="max-w-xl">
      <div className="grid gap-5">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 [&>dt]:text-muted-foreground">
          <dt>De</dt>
          <dd className="line-through">{formatDayAndTime(startsAt, timezone)}</dd>
          <dt>Para</dt>
          <dd className="font-bold">{formatDayAndTime(chosen.startsAt, timezone)}</dd>
          <dt>Serviço</dt>
          <dd className="wrap-anywhere">
            {appointment.service.name} com {appointment.professional.name}
          </dd>
          <dt>Preço</dt>
          <dd>{formatPrice(appointment.priceCents)}, o mesmo</dd>
        </dl>
        <FailureNotice problem={problem} />
        <div className="flex flex-wrap gap-3">
          <PendingButton pending={isPending} pendingLabel="Mudando…" onClick={move}>
            Mudar horário
          </PendingButton>
          <Button variant="outline" onClick={() => chooseAgain(null)}>
            Escolher outro
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function CancelDialog({ appointment, setup, onClose }: ActionDialogProps) {
  const { id, startsAt } = appointment;
  const { timezone } = setup.business;
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  const cancel = () =>
    send({
      method: "POST",
      url: `/api/public/${setup.slug}/appointments/${id}/cancel`,
      onDone: () => {
        announce("Horário cancelado.");
        onClose();
      },
      onFailure: (failure) => {
        const isOver = isVisitOver(failure);
        if (isOver) onClose();
        return isOver;
      },
    });
  return (
    <Dialog title="Cancelar o horário?" onClose={onClose}>
      <div className="grid gap-5">
        <div className="wrap-anywhere">
          <p className="font-bold">{formatDayAndTime(startsAt, timezone)}</p>
          <p>{summarize(appointment)}</p>
        </div>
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
          <Button variant="outline" onClick={onClose}>
            Manter
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
