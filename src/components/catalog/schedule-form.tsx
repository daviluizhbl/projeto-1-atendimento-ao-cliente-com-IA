"use client";

import { useState } from "react";
import * as z from "zod/mini";
import { AffectedList } from "@/components/agenda/affected-list";
import type { AgendaSetup } from "@/components/agenda/setup";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { Form, SubmitRow } from "@/components/form/form";
import {
  useWeekRows,
  WeekEditor,
  withoutLabel,
  type WeekInterval,
} from "@/components/form/week-editor";
import { useAnnounce } from "@/components/notices";

interface ScheduleFormProps {
  professionalId: string;
  schedule: { shifts: WeekInterval[]; breaks: WeekInterval[] };
  setup: AgendaSetup;
}

const saved = z.object({ affected });
const INCOMPLETE = "Preencha o começo e o fim de cada horário.";

export function ScheduleForm({ professionalId, schedule, setup }: ScheduleFormProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const shifts = useWeekRows(schedule.shifts);
  const breaks = useWeekRows(schedule.breaks);
  const [left, setLeft] = useState<AgendaItem[]>([]);

  const save = () => {
    const [working, resting] = [shifts.read(), breaks.read()];
    if (!working) return request.refuse({ shifts: INCOMPLETE });
    if (!resting) return request.refuse({ breaks: INCOMPLETE });
    request.send({
      method: "PUT",
      url: `/api/professionals/${professionalId}/schedule`,
      body: { shifts: working.map(withoutLabel), breaks: resting },
      schema: saved,
      onDone: ({ affected: appointments }) => {
        announce("Horário de trabalho salvo.");
        shifts.forget();
        breaks.forget();
        setLeft(appointments);
      },
    });
  };

  return (
    <div className="grid gap-6">
      {left.length > 0 && (
        <AffectedList
          appointments={left}
          setup={setup}
          reason="Há horários marcados fora do novo expediente."
        />
      )}
      <Form request={request} onSubmit={save}>
        <WeekEditor
          emptyDay="Não atende"
          lists={[
            {
              ...shifts,
              name: "shifts",
              noun: "turno",
              starting: { start: "09:00", end: "18:00" },
            },
            {
              ...breaks,
              name: "breaks",
              noun: "pausa",
              starting: { start: "12:00", end: "13:00" },
              isNamed: true,
            },
          ]}
        />
        <SubmitRow request={request} label="Salvar horário" />
      </Form>
    </div>
  );
}
