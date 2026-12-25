import { cn } from "cn";
import { ChevronDown } from "lucide-react";

/** O do próprio navegador: no celular ele abre a roda de escolha que a pessoa já conhece. */
function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <span className={cn("relative block h-12", className)}>
      <select
        data-slot="select"
        className="size-full min-w-0 cursor-pointer appearance-none truncate rounded-md border border-input bg-background pr-10 pl-3 text-base transition-colors hover:border-foreground focus-visible:-outline-offset-1 aria-invalid:border-destructive aria-invalid:outline-destructive"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        size={20}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2"
      />
    </span>
  );
}

export { Select };
