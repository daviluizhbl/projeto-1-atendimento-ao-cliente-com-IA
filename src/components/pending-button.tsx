import { Button } from "@/components/ui/button";

interface PendingButtonProps extends React.ComponentProps<typeof Button> {
  pending: boolean;
  pendingLabel: string;
  /** Outro botão da mesma tela está trabalhando: este não responde, nem finge que é ele. */
  waiting?: boolean;
}

/**
 * Botão que ignora novos toques enquanto a ação corre. Não usa `disabled` porque o foco do
 * teclado se perderia. Enter num campo do formulário também passa por este clique.
 */
export function PendingButton({
  pending,
  pendingLabel,
  waiting = false,
  onClick,
  children,
  ...props
}: PendingButtonProps) {
  const isLocked = pending || waiting;
  return (
    <Button
      aria-disabled={isLocked}
      onClick={(event) => (isLocked ? event.preventDefault() : onClick?.(event))}
      {...props}
    >
      {pending ? pendingLabel : children}
    </Button>
  );
}
