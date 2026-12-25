"use client";

import { useState } from "react";
import * as z from "zod/mini";
import { AffectedList } from "@/components/agenda/affected-list";
import type { AgendaSetup } from "@/components/agenda/setup";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { SelectField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import type { ClosureKind } from "@/generated/prisma/enums";
import { formatDate } from "@/lib/format";

interface Closure {
  id: string;
  date: string;
  kind: ClosureKind;
  name: string;
}

interface ClosuresProps {
  closures: Closure[];
  setup: AgendaSetup;
}

const KIND_LABELS: Record<ClosureKind, string> = { holiday: "Feriado", day_off: "Folga" };

const saved = z.object({ affected });

export function Closures({ closures, setup }: ClosuresProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const [left, setLeft] = useState<AgendaItem[]>([]);

  const add = (data: FormData, form: HTMLFormElement) =>
    request.send({
      method: "POST",
      url: "/api/business/closures",
      body: {
        date: textOf(data, "date"),
        kind: textOf(data, "kind"),
        name: textOf(data, "name"),
      },
      schema: saved,
      onDone: ({ affected: appointments }) => {
        announce("Dia fechado. Ninguém marca nele.");
        setLeft(appointments);
        form.reset();
      },
    });

  return (
    <div className="grid gap-6">
      {closures.length > 0 ? (
        <ul role="list" aria-label="Próximos dias fechados" className="divide-y border-y">
          {closures.map((closure) => (
            <ClosureRow key={closure.id} {...closure} />
          ))}
        </ul>
      ) : (
        <p className="border-y py-4 text-muted-foreground">Nenhum dia fechado pela frente.</p>
      )}
      {left.length > 0 && (
        <AffectedList
          appointments={left}
          setup={setup}
          reason="Há horários marcados no dia que você fechou."
        />
      )}
      <Form request={request} onSubmit={add}>
        <div className="grid gap-x-3 gap-y-5 sm:grid-cols-[11rem_9rem_minmax(0,1fr)]">
          <TextField label="Dia" name="date" type="date" min={setup.today} />
          <SelectField label="Tipo" name="kind" defaultValue="holiday">
            {Object.entries(KIND_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Nome"
            name="name"
            maxLength={80}
            autoComplete="off"
            placeholder="Carnaval"
          />
        </div>
        <SubmitRow request={request} label="Fechar este dia" />
      </Form>
    </div>
  );
}

function ClosureRow({ id, date, kind, name }: Closure) {
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold wrap-anywhere">{name}</p>
          <p className="text-sm text-muted-foreground">
            {formatDate(date)} · {KIND_LABELS[kind]}
          </p>
        </div>
        <PendingButton
          variant="ghost"
          size="sm"
          pending={isPending}
          pendingLabel="Abrindo…"
          aria-label={`Voltar a abrir em ${formatDate(date, "short")}`}
          onClick={() =>
            send({
              method: "DELETE",
              url: `/api/business/closures/${id}`,
              onDone: () => announce("O negócio volta a abrir neste dia."),
            })
          }
        >
          Voltar a abrir
        </PendingButton>
      </div>
      <FailureNotice problem={problem} className="my-1" />
    </li>
  );
}
