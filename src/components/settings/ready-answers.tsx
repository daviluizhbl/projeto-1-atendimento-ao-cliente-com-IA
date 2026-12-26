"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { changesIn } from "@/components/form/edits";
import { TextAreaField, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { EmptyState } from "@/components/panel/page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useDialog } from "@/components/use-dialog";

interface ReadyAnswer {
  id: string;
  title: string;
  keywords: string[];
  answer: string;
}

export function ReadyAnswers({ answers }: { answers: ReadyAnswer[] }) {
  /** Nulo: uma resposta nova. */
  const { current, open, close } = useDialog<{ answer: ReadyAnswer | null }>();
  const newAnswer = (
    <Button onClick={() => open({ answer: null })}>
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
                  onClick={() => open({ answer })}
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
      {current && <AnswerDialog answer={current.answer} onClose={close} />}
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

  const save = (data: FormData, form: HTMLFormElement) => {
    const typed = {
      title: textOf(data, "title"),
      keywords: textOf(data, "keywords")
        .split(/[,;\n]/)
        .map((word) => word.trim())
        .filter(Boolean),
      answer: textOf(data, "answer"),
    };
    request.send({
      url,
      ...(answer
        ? { method: "PATCH", body: changesIn(form, typed) }
        : { method: "POST", body: typed }),
      onDone: () => {
        announce("Resposta salva.");
        onClose();
      },
    });
  };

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
          placeholder="estacionamento, estacionar, vaga de carro"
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
  const request = useRequest();
  const [isAsking, setIsAsking] = useState(false);
  const remove = () =>
    request.send({
      method: "DELETE",
      url,
      onDone: () => {
        announce("Resposta apagada.");
        onDone();
      },
    });
  return (
    <div className="mt-5 border-t pt-4">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-3 px-3 text-destructive"
        onClick={() => setIsAsking(true)}
      >
        Apagar esta resposta
      </Button>
      {isAsking && (
        <ConfirmDialog
          title="Apagar esta resposta?"
          detail="O robô deixa de responder sobre este assunto, e o texto não volta."
          confirmLabel="Apagar"
          pendingLabel="Apagando…"
          request={request}
          onConfirm={remove}
          onClose={() => setIsAsking(false)}
        />
      )}
    </div>
  );
}
