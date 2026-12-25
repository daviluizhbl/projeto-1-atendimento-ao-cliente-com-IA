"use client";

import { useRef, useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { LoginLink } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { contactName } from "./conversation-list";
import { useKeptReply } from "./kept-reply";
import { isMine, type Reading } from "./open-conversation";

const MAX_TEXT = 4_096;

export function Reply(reading: Reading) {
  const { conversation, memberId, seenId } = reading;
  const { id, status, customer, draft } = conversation;
  const announce = useAnnounce();
  const { send, isPending, problem, refuse } = useRequest();
  const field = useRef<HTMLTextAreaElement>(null);
  // Enquanto ninguém mexe, o campo segue a sugestão da IA.
  const { typed, spentId, isSending, setSending, keep, spend, forget } = useKeptReply(memberId, id);
  const suggestion = draft && draft.id !== spentId ? draft : null;
  const text = typed ?? suggestion?.text ?? "";
  const isSuggestion = suggestion !== null && typed === null;

  const [shownId, setShownId] = useState<string | null>(null);
  if (suggestion && suggestion.id !== shownId) setShownId(suggestion.id);
  const isWithdrawn = draft === null && shownId !== null && shownId !== spentId;

  const submit = () => {
    if (isSending) return;
    if (text.trim() === "") return refuse({ text: "Escreva a mensagem." });
    const isOnItsWay = send({
      method: "POST",
      url: `/api/conversations/${id}/messages`,
      body: { text, lastReceivedId: seenId },
      // Se a resposta do servidor se perdeu e o cliente escreveu no meio, a mensagem é a mesma.
      sameAs: { id, text },
      failureNotice: `A mensagem para ${contactName(customer)} não foi enviada.`,
      onDone: () => {
        setSending(false);
        if (draft) spend(draft.id);
        forget(text);
        announce("Mensagem enviada.");
      },
      onFailure: () => {
        setSending(false);
        return false;
      },
    });
    if (isOnItsWay) setSending(true);
  };
  const startOver = (dismissed: string) => {
    spend(dismissed);
    field.current?.focus();
  };

  const hint = [
    isSuggestion && "Sugestão da IA. Confira e edite antes de enviar: nada saiu ainda.",
    isWithdrawn &&
      typed === null &&
      status === "waiting_human" &&
      "A sugestão da IA saiu daqui: ela não contava com a mensagem nova.",
    !isMine(reading) &&
      `Ao enviar, você assume a conversa${status === "automated" ? " e o robô para de responder" : ""}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const error = problem?.failure.fields.text ?? problem?.failure.message;

  return (
    <form
      noValidate
      method="post"
      className="grid gap-2 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor="resposta" className="font-semibold">
        Sua resposta
      </label>
      {hint && (
        <p id="resposta-dica" className="text-sm text-pretty text-muted-foreground">
          {hint}
        </p>
      )}
      <div className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Textarea
          id="resposta"
          ref={field}
          value={text}
          maxLength={MAX_TEXT}
          aria-describedby={hint ? "resposta-dica" : undefined}
          aria-invalid={Boolean(problem?.failure.fields.text)}
          onChange={(event) => keep(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit();
          }}
          className="max-h-[30dvh] min-h-26"
        />
        <div className="flex gap-2 sm:grid">
          <PendingButton type="submit" pending={isPending || isSending} pendingLabel="Enviando…">
            Enviar
          </PendingButton>
          {isSuggestion && (
            <Button variant="outline" onClick={() => startOver(suggestion.id)}>
              Escrever do zero
            </Button>
          )}
        </div>
      </div>
      {problem && (
        <p key={problem.attempt} role="alert" className="text-destructive">
          {error}
          <LoginLink failure={problem.failure} />
        </p>
      )}
    </form>
  );
}

/** A conversa fechou, ou as 24 horas passaram, com uma resposta pela metade. */
export function UnsentReply({ conversation, memberId }: Omit<Reading, "seenId">) {
  const { typed, keep } = useKeptReply(memberId, conversation.id);
  if (!typed?.trim()) return null;
  return (
    <div className="mt-4 grid justify-items-start gap-2">
      <h3 className="font-semibold">O que você escrevia não foi enviado</h3>
      <p className="max-h-[30dvh] w-full overflow-y-auto rounded-md bg-muted px-3 py-2 wrap-anywhere whitespace-pre-wrap">
        {typed}
      </p>
      <Button variant="outline" size="sm" onClick={() => keep(null)}>
        Descartar
      </Button>
    </div>
  );
}
