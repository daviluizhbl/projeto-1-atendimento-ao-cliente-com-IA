import { Button } from "@/components/ui/button";

interface PendingButtonProps extends React.ComponentProps<typeof Button> {
  pending: boolean;
  pendingLabel: string;
}

/**
 * Botão que ignora novos toques enquanto a ação corre. Não usa `disabled` porque o foco do
 * teclado se perderia. Enter num campo do formulário também passa por este clique.
 */
export function PendingButton({
  pending,
  pendingLabel,
  onClick,
  children,
  ...props
}: PendingButtonProps) {
  return (
    <Button
      aria-disabled={pending}
      onClick={(event) => (pending ? event.preventDefault() : onClick?.(event))}
      {...props}
    >
      {pending ? pendingLabel : children}
    </Button>
  );
}
