"use client";

import { useRequest } from "@/components/api/use-request";
import { DurationField } from "@/components/form/duration-field";
import { changesIn } from "@/components/form/edits";
import { CheckField, FieldGroup, SelectField, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { durationOf, textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { formatDuration, formatMinute } from "@/lib/format";
import { parseMinute } from "@/lib/parse";

export interface Policies {
  slotStepMinutes: number;
  cancelMinNoticeMinutes: number;
  rescheduleMinNoticeMinutes: number;
  waitlistOfferMinutes: number;
  quietFromMinute: number;
  quietUntilMinute: number;
}

const STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120];

export function PoliciesForm({ policies }: { policies: Policies }) {
  const announce = useAnnounce();
  const request = useRequest();
  const { slotStepMinutes } = policies;
  const steps = [...new Set([...STEPS, slotStepMinutes])].sort((a, b) => a - b);

  const save = (data: FormData, form: HTMLFormElement) =>
    request.send({
      method: "PATCH",
      url: "/api/business/policies",
      body: changesIn(form, {
        slotStepMinutes: Number(textOf(data, "slotStepMinutes")),
        cancelMinNoticeMinutes: durationOf(data, "cancelMinNoticeMinutes"),
        rescheduleMinNoticeMinutes: durationOf(data, "rescheduleMinNoticeMinutes"),
        waitlistOfferMinutes: durationOf(data, "waitlistOfferMinutes"),
      }),
      onDone: () => announce("Regras salvas."),
    });

  return (
    <Form request={request} onSubmit={save}>
      <SelectField
        label="Os horários começam a cada"
        name="slotStepMinutes"
        hint="De 15 em 15 minutos, o cliente vê 09:00, 09:15, 09:30 e assim por diante."
        defaultValue={slotStepMinutes}
        className="max-w-xs"
      >
        {steps.map((minutes) => (
          <option key={minutes} value={minutes}>
            {formatDuration(minutes)}
          </option>
        ))}
      </SelectField>
      <DurationField
        label="Para cancelar sozinho, avisar com"
        name="cancelMinNoticeMinutes"
        hint="Mais perto que isso, só a equipe cancela."
        defaultValue={policies.cancelMinNoticeMinutes}
      />
      <DurationField
        label="Para remarcar sozinho, avisar com"
        name="rescheduleMinNoticeMinutes"
        hint="Mais perto que isso, só a equipe remarca."
        defaultValue={policies.rescheduleMinNoticeMinutes}
      />
      <DurationField
        label="Prazo para aceitar uma vaga da lista de espera"
        name="waitlistOfferMinutes"
        hint="Sem resposta até lá, a vaga vai para a próxima pessoa."
        defaultValue={policies.waitlistOfferMinutes}
      />
      <SubmitRow request={request} label="Salvar regras" />
    </Form>
  );
}

/** Só as ofertas esperam: lembrete é de um horário que a pessoa marcou. */
export function QuietHoursForm({ policies }: { policies: Policies }) {
  const announce = useAnnounce();
  const request = useRequest();
  const { quietFromMinute, quietUntilMinute } = policies;
  const isQuiet = quietFromMinute !== quietUntilMinute;

  const save = (form: FormData) => {
    const from = form.has("isQuiet") ? parseMinute(textOf(form, "quietFromMinute")) : 0;
    const until = form.has("isQuiet") ? parseMinute(textOf(form, "quietUntilMinute")) : 0;
    request.send({
      method: "PATCH",
      url: "/api/business/policies",
      body: { quietFromMinute: from, quietUntilMinute: until },
      onDone: () => announce("Silêncio salvo."),
    });
  };

  return (
    <Form request={request} onSubmit={save} className="group">
      <CheckField
        name="isQuiet"
        label="Segurar as ofertas da lista de espera"
        hint="A vaga que abrir nesse período só é oferecida quando ele acabar. Lembretes saem na hora deles."
        defaultChecked={isQuiet}
      />
      <FieldGroup label="Período" className="not-group-has-checked:hidden">
        <div className="mt-1 grid max-w-sm grid-cols-2 gap-x-3">
          <TextField
            label="Das"
            name="quietFromMinute"
            type="time"
            defaultValue={formatMinute(isQuiet ? quietFromMinute : 22 * 60)}
          />
          <TextField
            label="Até as"
            name="quietUntilMinute"
            type="time"
            defaultValue={formatMinute(isQuiet ? quietUntilMinute : 8 * 60)}
          />
        </div>
      </FieldGroup>
      <SubmitRow request={request} label="Salvar silêncio" />
    </Form>
  );
}
