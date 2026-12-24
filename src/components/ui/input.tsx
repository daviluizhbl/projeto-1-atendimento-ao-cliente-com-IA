import { cn } from "cn";

// O texto fica em 16 px: abaixo disso o iPhone dá zoom na página ao focar o campo.
function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "h-12 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base transition-colors hover:border-foreground focus-visible:-outline-offset-1 aria-invalid:border-destructive aria-invalid:outline-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
