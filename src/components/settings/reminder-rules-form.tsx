"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { DurationField } from "@/components/form/duration-field";
import { CheckField } from "@/components/form/fields";
import { FieldProblem, Form, SubmitRow } from "@/components/form/form";
import { durationOf } from "@/components/form/read";
import { useAnnounce } from "@/components/panel/notices";
import { Button } from "@/components/ui/button";

interface ReminderRule {
  minutesBefore: number;
  asksForConfirmation: boolean;
}

const MAX_RULES = 5;
const NEW_RULE: ReminderRule = { minutesBefore: 24 * 60, asksForConfirmation: false };

export function ReminderRulesForm({ rules }: { rules: ReminderRule[] }) {
  const announce = useAnnounce();
  const request = useRequest();
  const [rows, setRows] = useState(() => rules.map((rule, key) => ({ key, rule })));

  const save = (form: FormData) =>
    request.send({
      method: "PUT",
      url: "/api/business/reminders",
      body: {
        rules: rows.map(({ key }) => ({
          minutesBefore: durationOf(form, `antes-${key}`),
          asksForConfirmation: form.has(`confirma-${key}`),
        })),
      },
      onDone: () => announce("Lembretes salvos."),
    });

  return (
    <Form request={request} onSubmit={save}>
      {rows.length > 0 ? (
        <ul role="list" aria-label="Lembretes" className="divide-y border-y">
          {rows.map(({ key, rule }) => (
            <li key={key} className="flex items-start gap-2 py-3">
              <div className="grid flex-1 gap-x-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
                <DurationField
                  label="Quanto antes"
                  name={`antes-${key}`}
                  defaultValue={rule.minutesBefore}
                />
                <CheckField
                  name={`confirma-${key}`}
                  label="Pedir para confirmar a presença"
                  defaultChecked={rule.asksForConfirmation}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Tirar este lembrete"
                onClick={() => setRows((all) => all.filter((row) => row.key !== key))}
              >
                <X size={18} />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-y py-4 text-muted-foreground">Nenhum lembrete: ninguém é avisado.</p>
      )}
      <FieldProblem name="rules" />
      <SubmitRow request={request} label="Salvar lembretes">
        {rows.length < MAX_RULES && (
          <Button
            variant="outline"
            onClick={() =>
              setRows((all) => [
                ...all,
                { key: Math.max(-1, ...all.map(({ key }) => key)) + 1, rule: NEW_RULE },
              ])
            }
          >
            <Plus size={20} />
            Outro lembrete
          </Button>
        )}
      </SubmitRow>
    </Form>
  );
}
