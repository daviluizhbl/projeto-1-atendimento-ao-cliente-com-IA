"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { TextAreaField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/panel/notices";
import { EmptyState } from "@/components/panel/page";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

interface ReadyAnswer {
  id: string;
  title: string;
  keywords: string[];
  answer: string;
}

export function ReadyAnswers({ answers }: { answers: ReadyAnswer[] }) {
  const [open, setOpen] = useState<ReadyAnswer | "new" | null>(null);
  const newAnswer = (
    <Button onClick={() => setOpen("new")}>
      <Plus size={20} />
      Nova resposta
    </Button>
  );
  return (
    <div className="grid gap-5">
      {answers.length > 0 ? (
        <>
          <ul role="list" aria-label="Respostas prontas" className="divide-y border-y">
            {answers.map((answer) => (
              <li key={answer.id} className="relative px-2 py-3 transition-colors hover:bg-muted">
                <button
                  type="button"
                  onClick={() => setOpen(answer)}
                  className="cursor-pointer text-left font-semibold wrap-anywhere -outline-offset-2 after:absolute after:inset-0"
                >
                  {answer.title}
                </button>
                <p className="line-clamp-2 text-pretty wrap-anywhere">{answer.answer}</p>
                <p className="text-sm wrap-anywhere text-muted-foreground">
                  Palavras: {answer.keywords.join(", ")}
                </p>
              </li>
            ))}
          </ul>
          <div>{newAnswer}</div>
        </>
      ) : (
        <EmptyState
          title="Nenhuma resposta pronta"
          detail="Endereço e pagamento ele já responde, pelos dados do negócio. Comece pelo que mais perguntam: estacionamento, convênio, atraso."
        >
          {newAnswer}
        </EmptyState>
      )}
      {open && <AnswerDialog answer={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </div>
  );
}

interface AnswerDialogProps {
  answer: ReadyAnswer | null;
  onClose: () => void;
}

function AnswerDialog({ answer, onClose }: AnswerDialogProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const url = answer ? `/api/business/answers/${answer.id}` : "/api/business/answers";

  const save = (form: FormData) =>
    request.send({
      method: answer ? "PUT" : "POST",
      url,
      body: {
        title: textOf(form, "title"),
        keywords: textOf(form, "keywords")
          .split(/[,;\n]/)
          .map((word) => word.trim())
          .filter(Boolean),
        answer: textOf(form, "answer"),
      },
      onDone: () => {
        announce("Resposta salva.");
        onClose();
      },
    });

  return (
    <Dialog title={answer ? "Editar resposta" : "Nova resposta"} onClose={onClose}>
      <Form request={request} onSubmit={save}>
        <TextField
          label="Assunto"
          name="title"
          hint="Só a equipe vê."
          maxLength={60}
          autoComplete="off"
          placeholder="Estacionamento"
          defaultValue={answer?.title}
        />
        <TextField
          label="Palavras que o cliente usa"
          name="keywords"
          hint="Separadas por vírgula. Acento, maiúscula e plural não fazem diferença."
          autoComplete="off"
          placeholder="estacionamento, estacionar, vaga"
          defaultValue={answer?.keywords.join(", ")}
        />
        <TextAreaField
          label="Resposta"
          name="answer"
          maxLength={1_000}
          className="[&_textarea]:min-h-32"
          defaultValue={answer?.answer}
        />
        <SubmitRow request={request} label="Salvar resposta" />
      </Form>
      {answer && <DeleteAnswer url={url} onDone={onClose} />}
    </Dialog>
  );
}

function DeleteAnswer({ url, onDone }: { url: string; onDone: () => void }) {
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  return (
    <div className="mt-5 border-t pt-4">
      <PendingButton
        variant="ghost"
        size="sm"
        className="-ml-3 px-3 text-destructive"
        pending={isPending}
        pendingLabel="Apagando…"
        onClick={() =>
          send({
            method: "DELETE",
            url,
            onDone: () => {
              announce("Resposta apagada.");
              onDone();
            },
          })
        }
      >
        Apagar esta resposta
      </PendingButton>
      <FailureNotice problem={problem} className="mt-2" />
    </div>
  );
}
