"use client";

import type { Request } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

interface ConfirmDialogProps {
  /** A pergunta: "Apagar esta resposta?". */
  title: string;
  /** O que acontece se a pessoa disser que sim. */
  detail: string;
  confirmLabel: string;
  pendingLabel: string;
  request: Pick<Request, "problem" | "progressOf">;
  onConfirm: () => void;
  onClose: () => void;
}

/** Para o que não tem volta, ou que para o atendimento inteiro: um toque só é pouco. */
export function ConfirmDialog({
  title,
  detail,
  confirmLabel,
  pendingLabel,
  request: { problem, progressOf },
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="grid gap-5">
        <p className="text-pretty">{detail}</p>
        <FailureNotice problem={problem} />
        <div className="flex flex-wrap gap-3">
          <PendingButton
            variant="destructive"
            {...progressOf()}
            pendingLabel={pendingLabel}
            onClick={onConfirm}
          >
            {confirmLabel}
          </PendingButton>
          <Button variant="outline" onClick={onClose}>
            Voltar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
