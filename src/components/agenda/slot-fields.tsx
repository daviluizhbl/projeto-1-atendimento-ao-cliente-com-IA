"use client";

import { useState } from "react";
import type { Failure } from "@/components/api/call-api";
import { alternativesIn, openingsAnswer, type Opening } from "@/components/api/schemas";
import { useApiData } from "@/components/api/use-api-data";
import { TextField } from "@/components/form/fields";
import { formatMinute } from "@/lib/format";
import { parseMinute } from "@/lib/parse";
import { instantAt, localDate, minuteOfDay } from "@/lib/time";
import { TimeChoice } from "./time-choice";

/** O dia e a hora como estão nos campos. */
export interface SlotDraft {
  date: string;
  time: string;
}

/** O instante digitado, ou nulo enquanto falta o dia ou a hora. */
export function instantOf({ date, time }: SlotDraft, timezone: string): Date | null {
  const minute = parseMinute(time);
  return date === "" || minute === null ? null : instantAt(date, minute, timezone);
}

export const draftOf = (startsAt: Date, timezone: string): SlotDraft => ({
  date: localDate(startsAt, timezone),
  time: formatMinute(minuteOfDay(startsAt, timezone)),
});

/**
 * Os horários que o servidor sugeriu no lugar do que estava ocupado. Valem só para o que foi
 * pedido (`wish`: o serviço, quem atende): mudou, deixam de aparecer.
 */
export function useAlternatives(wish: string) {
  const [last, setLast] = useState<{ wish: string; openings: Opening[] } | null>(null);
  return {
    alternatives: last?.wish === wish ? last.openings : [],
    remember: (failure: Failure) => {
      setLast({ wish, openings: alternativesIn(failure.details) });
      return false;
    },
  };
}

interface SlotFieldsProps {
  value: SlotDraft;
  onChange: (value: SlotDraft) => void;
  timezone: string;
  /** De onde vêm os horários livres deste dia. Nulo enquanto falta escolher algo. */
  openingsUrl: (span: { from: string; to: string }) => string | null;
  alternatives: Opening[];
}

/**
 * Dia e hora, com os horários livres à mão. A equipe também pode digitar outra hora: encaixe
 * não segue a grade, e quem diz se cabe é o servidor.
 */
export function SlotFields({
  value,
  onChange,
  timezone,
  openingsUrl,
  alternatives,
}: SlotFieldsProps) {
  const { date, time } = value;
  const url = date === "" ? null : openingsUrl({ from: date, to: date });
  const { data, failure, isLoading, retry } = useApiData(url, openingsAnswer);
  const chosen = instantOf(value, timezone)?.toISOString() ?? null;
  const pick = (startsAt: Date) => onChange(draftOf(startsAt, timezone));

  return (
    <div className="grid gap-5">
      {alternatives.length > 0 && (
        <TimeChoice
          label="Horários próximos que estão livres"
          openings={alternatives}
          timezone={timezone}
          value={chosen}
          onChange={pick}
          emptyText=""
          withDay
        />
      )}
      <div className="grid grid-cols-2 gap-x-3">
        <TextField
          label="Dia"
          type="date"
          value={date}
          onChange={(event) => onChange({ date: event.target.value, time })}
        />
        <TextField
          label="Hora"
          name="startsAt"
          type="time"
          value={time}
          onChange={(event) => onChange({ date, time: event.target.value })}
        />
      </div>
      {url !== null && (
        <TimeChoice
          label="Livres neste dia"
          openings={isLoading ? undefined : (data?.openings ?? [])}
          failure={failure}
          retry={retry}
          timezone={timezone}
          value={chosen}
          onChange={pick}
          emptyText="Nenhum horário livre neste dia. Escolha outro, ou digite a hora de um encaixe."
        />
      )}
    </div>
  );
}
