import { cn } from "cn";
import { Button } from "@/components/ui/button";

export interface SlipLine {
  label: string;
  /** Vazio enquanto a pessoa não escolheu. */
  value: React.ReactNode;
  /** Como voltar atrás. `name` diz de quê, para quem ouve só o botão. */
  action?: { text: string; name?: string; onClick: () => void };
}

/** A ficha do horário, que se preenche a cada escolha. É o resumo a que o cliente diz sim. */
export function Slip({ lines, className }: { lines: SlipLine[]; className?: string }) {
  return (
    <dl
      className={cn(
        "overflow-hidden rounded-lg border px-4",
        lines.every(({ value }) => !value) && "max-lg:hidden",
        className,
      )}
    >
      {lines.map(({ label, value, action }) => (
        <div
          key={label}
          className={cn(
            // A borda de cima da primeira linha à vista, seja qual for, some sob a da ficha.
            "-mt-px grid min-h-16 grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-3 border-t py-2",
            // No celular, a linha em branco só empurraria a pergunta para longe.
            !value && "max-lg:hidden",
          )}
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="col-start-1 min-h-6 font-semibold text-pretty wrap-anywhere">{value}</dd>
          {value && action && (
            <dd className="col-start-2 row-span-2 row-start-1">
              <Button
                variant="ghost"
                size="sm"
                className="-mr-3 px-3 underline underline-offset-4"
                aria-label={action.name}
                onClick={action.onClick}
              >
                {action.text}
              </Button>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}
