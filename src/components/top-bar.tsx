import { cn } from "cn";

interface TopBarProps {
  children: React.ReactNode;
  /** Só para igualar a largura do conteúdo logo abaixo. */
  className?: string;
}

/** Barra do topo, a mesma dentro e fora do painel. O anel de foco clareia sobre a tinta. */
export function TopBar({ children, className }: TopBarProps) {
  return (
    <header className="bg-primary text-primary-foreground [--ring:var(--primary-foreground)]">
      <div
        className={cn(
          "mx-auto flex min-h-16 max-w-5xl flex-wrap items-center gap-x-4 px-4",
          className,
        )}
      >
        {children}
      </div>
    </header>
  );
}
