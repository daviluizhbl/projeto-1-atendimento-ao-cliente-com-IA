import { cn } from "cn";

/** Cresce com o texto, até onde cabe na tela. */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content max-h-[50dvh] min-h-24 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2.5 text-base transition-colors hover:border-foreground focus-visible:-outline-offset-1 aria-invalid:border-destructive aria-invalid:outline-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
