"use client";

import { useState } from "react";
import * as z from "zod/mini";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { CheckField, SelectField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatDayAndTime } from "@/lib/format";
import { addDaysToDate, instantAt } from "@/lib/time";
import { AffectedList, useTellIfGone } from "./affected-list";
import { OwnAgendaNote } from "./own-agenda-note";
import { canChange, type AgendaSetup } from "./setup";
import { instantOf } from "./slot-fields";

const EVERYONE = "todos";

const created = z.object({ affected });

/** Um pedaço da agenda fechado para novos horários. */
export interface TimeBlock {
  id: string;
  /** Nulo: o negócio inteiro. */
  professionalId: string | null;
  startsAt: Date;
  endsAt: Date;
  reason: string | null;
}

interface NewBlockDialogProps {
  setup: AgendaSetup;
  date: string;
  professionalId?: string;
  onClose: () => void;
}

export function NewBlockDialog({ setup, date, professionalId, onClose }: NewBlockDialogProps) {
  const { timezone, professionals, writes } = setup;
  const announce = useAnnounce();
  const request = useRequest();
  const [inside, setInside] = useState<AgendaItem[]>([]);
  const tellIfGone = useTellIfGone();
  const [who, setWho] = useState(professionalId ?? professionals[0]?.id ?? EVERYONE);
  const [isAllDay, setIsAllDay] = useState(false);
  const [from, setFrom] = useState({ date, time: "" });
  const [until, setUntil] = useState({ date, time: "" });

  const block = (form: FormData) => {
    const startsAt = isAllDay ? startOf(from.date, timezone) : instantOf(from, timezone);
    const endsAt = isAllDay
      ? startOf(until.date && addDaysToDate(until.date, 1), timezone)
      : instantOf(until, timezone);
    if (!startsAt || !endsAt) {
      request.refuse({
        ...(!startsAt && { startsAt: "Informe quando começa." }),
        ...(!endsAt && { endsAt: "Informe quando termina." }),
      });
      return;
    }
    const reason = String(form.get("reason")).trim() || null;
    request.send({
      method: "POST",
      url: "/api/time-blocks",
      body: { professionalId: who === EVERYONE ? null : who, startsAt, endsAt, reason },
      schema: created,
      onDone: ({ affected }) => {
        if (affected.length > 0) {
          // O título novo do diálogo já diz que bloqueou.
          setInside(affected);
          return tellIfGone("Horário bloqueado, com horários marcados dentro.");
        }
        announce("Horário bloqueado.");
        onClose();
      },
    });
  };

  if (inside.length > 0) {
    return (
      <Dialog title="Bloqueado, com gente marcada" onClose={onClose}>
        <AffectedList
          appointments={inside}
          setup={setup}
          reason="Estes horários ficaram dentro do bloqueio."
        />
      </Dialog>
    );
  }

  return (
    <Dialog title="Bloquear horário" onClose={onClose}>
      <Form request={request} onSubmit={block}>
        <OwnAgendaNote setup={setup} />
        {writes.kind === "all" && (
          <SelectField
            label="Agenda"
            name="professionalId"
            value={who}
            onChange={(event) => setWho(event.target.value)}
          >
            {professionals.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value={EVERYONE}>O negócio inteiro</option>
          </SelectField>
        )}
        <div>
          <CheckField
            label="O dia inteiro"
            checked={isAllDay}
            onChange={(event) => setIsAllDay(event.target.checked)}
          />
          <Moment
            label="Começa"
            name="startsAt"
            value={from}
            withTime={!isAllDay}
            onChange={(next) => {
              setFrom(next);
              // Quase todo bloqueio termina no dia em que começa.
              if (until.date === from.date || until.date < next.date) {
                setUntil({ ...until, date: next.date });
              }
            }}
          />
          <Moment
            label="Termina"
            name="endsAt"
            value={until}
            withTime={!isAllDay}
            onChange={setUntil}
          />
        </div>
        <TextField
          label="Motivo"
          name="reason"
          hint="Opcional. Só a equipe vê."
          maxLength={200}
          autoComplete="off"
        />
        <SubmitRow request={request} label="Bloquear horário" pendingLabel="Bloqueando…" />
      </Form>
    </Dialog>
  );
}

const startOf = (date: string, timezone: string): Date | null =>
  date === "" ? null : instantAt(date, 0, timezone);

interface MomentProps {
  label: string;
  name: string;
  value: { date: string; time: string };
  withTime: boolean;
  onChange: (value: { date: string; time: string }) => void;
}

const Moment = ({ label, name, value, withTime, onChange }: MomentProps) => (
  <div className="mt-3 grid grid-cols-2 gap-x-3">
    <TextField
      label={`${label} em`}
      name={withTime ? undefined : name}
      type="date"
      value={value.date}
      onChange={(event) => onChange({ ...value, date: event.target.value })}
    />
    {withTime && (
      <TextField
        label={`${label} às`}
        name={name}
        type="time"
        value={value.time}
        onChange={(event) => onChange({ ...value, time: event.target.value })}
      />
    )}
  </div>
);

interface BlockDialogProps {
  setup: AgendaSetup;
  block: TimeBlock;
  onClose: () => void;
}

export function BlockDialog({ setup, block, onClose }: BlockDialogProps) {
  const { timezone, professionals } = setup;
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  const owner =
    block.professionalId === null
      ? "O negócio inteiro"
      : professionals.find(({ id }) => id === block.professionalId)?.name;

  const remove = () =>
    send({
      method: "DELETE",
      url: `/api/time-blocks/${block.id}`,
      onDone: () => {
        announce("Bloqueio removido.");
        onClose();
      },
    });

  return (
    <Dialog title="Horário bloqueado" onClose={onClose}>
      <div className="grid gap-5">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 wrap-anywhere [&>dt]:text-muted-foreground">
          {owner && (
            <>
              <dt>Agenda</dt>
              <dd>{owner}</dd>
            </>
          )}
          <dt>Começa</dt>
          <dd>{formatDayAndTime(block.startsAt, timezone)}</dd>
          <dt>Termina</dt>
          <dd>{formatDayAndTime(block.endsAt, timezone)}</dd>
          {block.reason && (
            <>
              <dt>Motivo</dt>
              <dd>{block.reason}</dd>
            </>
          )}
        </dl>
        <FailureNotice problem={problem} />
        {canChange(setup, block.professionalId) ? (
          <div className="flex flex-wrap gap-3">
            <PendingButton
              variant="destructive"
              pending={isPending}
              pendingLabel="Removendo…"
              onClick={remove}
            >
              Remover bloqueio
            </PendingButton>
            <Button variant="outline" onClick={onClose}>
              Manter
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground">Só a administração pode remover este bloqueio.</p>
        )}
      </div>
    </Dialog>
  );
}
