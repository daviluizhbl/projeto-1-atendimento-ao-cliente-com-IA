"use client";

import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { wholeOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";

interface DailyLimitFormProps {
  usage: { limit: number; sent: number; codes: number; isOver: boolean };
}

export function DailyLimitForm({ usage: { limit, sent, codes, isOver } }: DailyLimitFormProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const save = (data: FormData) =>
    request.send({
      method: "PATCH",
      url: "/api/business/policies",
      body: { dailyMessageLimit: wholeOf(data, "dailyMessageLimit") },
      onDone: () => announce("Limite salvo."),
    });
  return (
    <Form request={request} onSubmit={save}>
      <p className="text-pretty">
        Hoje: <strong>{describe(sent, limit)}</strong>
        {codes > 0 && `, sendo ${codes === 1 ? "1 código" : `${codes} códigos`} da página pública`}.
        {isOver && (
          <strong className="mt-2 block w-fit rounded-sm bg-highlight px-1.5 text-highlight-foreground">
            {sent >= limit
              ? "O limite de hoje acabou: nenhuma mensagem paga sai até amanhã."
              : "Os códigos de hoje acabaram: ninguém confirma um telefone novo até amanhã."}
          </strong>
        )}
      </p>
      <TextField
        label="Mensagens pagas por dia, no máximo"
        name="dailyMessageLimit"
        inputMode="numeric"
        hint="De 10 a 10.000. Os códigos usam até a metade: a outra é dos lembretes e avisos."
        defaultValue={limit}
        className="max-w-xs"
      />
      <SubmitRow request={request} label="Salvar limite" />
    </Form>
  );
}

const describe = (sent: number, limit: number): string =>
  `${sent.toLocaleString("pt-BR")} de ${limit.toLocaleString("pt-BR")}`;
