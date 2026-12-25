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

const saved = z.object({ affected });

export function HoursForm({ hours, setup }: { hours: WeekInterval[]; setup: AgendaSetup }) {
  const announce = useAnnounce();
  const request = useRequest();
  const week = useWeekRows(hours);
  const [left, setLeft] = useState<AgendaItem[]>([]);

  const save = () => {
    const open = week.read();
    if (!open) return request.refuse({ hours: "Preencha o começo e o fim de cada horário." });
    request.send({
      method: "PUT",
      url: "/api/business/hours",
      body: { hours: open.map(withoutLabel) },
      schema: saved,
      onDone: ({ affected: appointments }) => {
        announce("Funcionamento salvo.");
        week.forget();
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
          reason="Há horários marcados fora do novo funcionamento."
        />
      )}
      <Form request={request} onSubmit={save}>
        <WeekEditor
          emptyDay="Fechado"
          lists={[
            {
              ...week,
              name: "hours",
              noun: "horário",
              starting: { start: "09:00", end: "18:00" },
            },
          ]}
        />
        <SubmitRow request={request} label="Salvar funcionamento" />
      </Form>
    </div>
  );
}
