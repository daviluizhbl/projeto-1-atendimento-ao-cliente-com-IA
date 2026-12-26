"use client";

import { useRequest } from "@/components/api/use-request";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { changesIn, forgetSent, noteSent } from "@/components/form/edits";
import { SelectField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { useDialog } from "@/components/use-dialog";

interface Periods {
  messageRetentionDays: number;
  inactiveCustomerRetentionDays: number;
}

const MONTH = 30;
const YEAR = 365;
const MESSAGE_DAYS = [MONTH, 3 * MONTH, 6 * MONTH, YEAR, 2 * YEAR, 5 * YEAR];
const CUSTOMER_DAYS = [6 * MONTH, YEAR, 2 * YEAR, 3 * YEAR, 5 * YEAR, 10 * YEAR];

export function RetentionForm({ periods }: { periods: Periods }) {
  const announce = useAnnounce();
  const request = useRequest();
  const shortening = useDialog<{ form: HTMLFormElement; changes: Partial<Periods> }>();

  const save = (changes: Partial<Periods>, onDone?: () => void) =>
    request.send({
      method: "PATCH",
      url: "/api/business/privacy",
      body: changes,
      onDone: () => {
        announce("Prazos salvos.");
        onDone?.();
      },
    });

  const submit = (data: FormData, form: HTMLFormElement) => {
    const changes = changesIn(form, {
      messageRetentionDays: Number(data.get("messageRetentionDays")),
      inactiveCustomerRetentionDays: Number(data.get("inactiveCustomerRetentionDays")),
    });
    const erases = Object.entries(changes).some(([name, days]) => days < periods[name as Period]);
    if (!erases) return save(changes);
    // Nada foi mandado ainda: quem desistir continua com o que escolheu na tela.
    forgetSent(form);
    shortening.open({ form, changes });
  };

  return (
    <>
      <Form request={request} onSubmit={submit}>
        <SelectField
          label="O texto das conversas"
          name="messageRetentionDays"
          hint="Conta de quando a mensagem foi escrita. Vale também para o motivo dos bloqueios na agenda."
          defaultValue={periods.messageRetentionDays}
          className="max-w-md"
        >
          {optionsFor(MESSAGE_DAYS, periods.messageRetentionDays)}
        </SelectField>
        <SelectField
          label="O cadastro de quem não volta"
          name="inactiveCustomerRetentionDays"
          hint="Conta do último horário, da última mensagem, da última espera por vaga ou da última mudança no cadastro. Somem o nome, o telefone e as conversas; os horários ficam na agenda, sem dizer de quem eram."
          defaultValue={periods.inactiveCustomerRetentionDays}
          className="max-w-md"
        >
          {optionsFor(CUSTOMER_DAYS, periods.inactiveCustomerRetentionDays)}
        </SelectField>
        <SubmitRow request={request} label="Salvar prazos" />
      </Form>
      {shortening.current && (
        <ConfirmDialog
          title="Guardar por menos tempo?"
          detail="O que já passou do novo prazo é apagado na próxima hora, e não volta."
          confirmLabel="Salvar e apagar"
          pendingLabel="Salvando…"
          request={request}
          onConfirm={() => {
            if (!shortening.current) return;
            const { form, changes } = shortening.current;
            noteSent(form);
            save(changes, shortening.close);
          }}
          onClose={shortening.close}
        />
      )}
    </>
  );
}

type Period = keyof Periods;

/** O prazo de agora entra na lista mesmo que não seja um dos de sempre. */
const optionsFor = (usual: number[], current: number) =>
  [...new Set([...usual, current])]
    .sort((a, b) => a - b)
    .map((days) => (
      <option key={days} value={days}>
        {describe(days)}
      </option>
    ));

function describe(days: number): string {
  if (days % YEAR === 0) return days === YEAR ? "1 ano" : `${days / YEAR} anos`;
  if (days % MONTH === 0 && days < YEAR) return days === MONTH ? "1 mês" : `${days / MONTH} meses`;
  return `${days} dias`;
}
