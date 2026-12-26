"use client";

import { useState } from "react";
import * as z from "zod/mini";
import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useOnLeave } from "@/components/use-on-leave";
import { formatPhone } from "@/lib/format";
import { PhoneLink } from "./phone-link";
import type { PublicSetup } from "./setup";

const sentCode = z.object({ id: z.string() });

interface SentCode {
  id: string;
  /** Do jeito que a pessoa digitou. */
  phone: string;
}

/** Com DDD e hífen, um número trocado salta aos olhos. */
function readable(typed: string): string {
  const digits = typed.replace(/\D/g, "");
  return /^\d{10,11}$/.test(digits) ? formatPhone(`+55${digits}`) : typed;
}

/**
 * Prova que o celular é de quem está na página: sem isso, qualquer um mexeria no horário dos
 * outros. Confirmado, a página se atualiza e `visitorPhone` deixa de ser nulo.
 */
export function PhoneCheck({
  slug,
  canConfirmPhone,
  business,
}: Pick<PublicSetup, "slug" | "canConfirmPhone" | "business">) {
  // O número de quem pediu o código e desistiu não fica à espera de quem vier depois.
  const [visit, setVisit] = useState(0);
  useOnLeave(() => setVisit((last) => last + 1));

  if (!canConfirmPhone) return <CallInstead phone={business.phone} />;
  return <PhoneSteps key={visit} slug={slug} />;
}

function PhoneSteps({ slug }: { slug: string }) {
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<SentCode | null>(null);

  if (!sent) return <PhoneForm slug={slug} phone={phone} onSent={setSent} />;
  return (
    <CodeForm
      // Outro código é outro campo, vazio.
      key={sent.id}
      slug={slug}
      sent={sent}
      onResent={setSent}
      onChangePhone={() => {
        setPhone(sent.phone);
        setSent(null);
      }}
    />
  );
}

/** Sem WhatsApp ligado, o negócio só marca por telefone. */
export const CallInstead = ({ phone }: { phone: string | null }) => (
  <p className="max-w-prose text-pretty">
    Por enquanto, os horários daqui são marcados direto com o estabelecimento
    {phone ? (
      <>
        : <PhoneLink phone={phone} />
      </>
    ) : (
      "."
    )}
  </p>
);

interface PhoneFormProps {
  slug: string;
  phone: string;
  onSent: (sent: SentCode) => void;
}

function PhoneForm({ slug, phone, onSent }: PhoneFormProps) {
  const request = useRequest({ refreshes: false });
  return (
    <Form
      request={request}
      onSubmit={(form) => {
        const typed = textOf(form, "phone");
        request.send({
          method: "POST",
          url: `/api/public/${slug}/verifications`,
          body: { phone: typed },
          schema: sentCode,
          onDone: ({ id }) => onSent({ id, phone: typed }),
        });
      }}
    >
      <TextField
        label="Celular com DDD"
        name="phone"
        type="tel"
        autoComplete="tel-national"
        placeholder="(11) 98888-7777"
        hint="Mandamos um código pelo WhatsApp para confirmar que o número é seu."
        defaultValue={phone}
        className="max-w-sm"
      />
      <SubmitRow request={request} label="Receber código" pendingLabel="Enviando…" />
    </Form>
  );
}

interface CodeFormProps {
  slug: string;
  sent: SentCode;
  onResent: (sent: SentCode) => void;
  onChangePhone: () => void;
}

function CodeForm({ slug, sent: { id, phone }, onResent, onChangePhone }: CodeFormProps) {
  const request = useRequest();
  const another = useRequest({ refreshes: false });
  return (
    <Form
      request={request}
      onSubmit={(form) =>
        request.send({
          method: "POST",
          url: `/api/public/${slug}/verifications/${id}/confirm`,
          body: { code: textOf(form, "code").trim() },
        })
      }
    >
      <TextField
        label="Código"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        autoFocus
        hint={`São 6 números, que chegam no WhatsApp ${readable(phone)}. Valem por 10 minutos.`}
        className="max-w-sm [&_input]:w-40 [&_input]:text-xl [&_input]:tracking-[0.25em] [&_input]:tabular-nums"
      />
      <SubmitRow request={request} label="Confirmar" pendingLabel="Conferindo…" />
      <div className="grid justify-items-start gap-2">
        <FailureNotice problem={another.problem} />
        <div className="flex flex-wrap gap-2">
          <PendingButton
            variant="outline"
            size="sm"
            pending={another.isPending}
            pendingLabel="Enviando…"
            onClick={() =>
              another.send({
                method: "POST",
                url: `/api/public/${slug}/verifications`,
                body: { phone },
                schema: sentCode,
                onDone: ({ id }) => onResent({ id, phone }),
              })
            }
          >
            Mandar outro código
          </PendingButton>
          <Button variant="outline" size="sm" onClick={onChangePhone}>
            Trocar o número
          </Button>
        </div>
      </div>
    </Form>
  );
}
