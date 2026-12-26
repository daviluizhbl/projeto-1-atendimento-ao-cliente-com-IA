import { cn } from "cn";
import { ChevronLeft } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useId } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** A mesma largura na barra do topo, no menu e no conteúdo. */
export const PANEL_WIDTH = "mx-auto max-w-6xl px-4 lg:px-6";

interface PanelPageProps {
  title: React.ReactNode;
  /** Para listas e quadros que levam o nome da página. */
  titleId?: string;
  /** Uma linha sob o título. */
  lead?: React.ReactNode;
  /** A página de onde esta se abre. */
  back?: { href: Route; label: string };
  /** O que se faz a partir daqui: fica ao lado do título. */
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function PanelPage({
  title,
  titleId,
  lead,
  back,
  actions,
  className,
  children,
}: PanelPageProps) {
  return (
    <section className={cn(PANEL_WIDTH, "py-5 lg:py-8", className)}>
      {back && (
        <Link
          href={back.href}
          className="-mt-2 mb-1 -ml-2 inline-flex min-h-11 items-center gap-1 rounded-md pr-3 pl-1 text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft size={20} />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 id={titleId} className="text-2xl font-bold text-balance wrap-anywhere">
            {title}
          </h1>
          {lead && <p className="max-w-prose text-pretty text-muted-foreground">{lead}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** Uma linha de texto ainda por vir: `line` é a altura da linha, `bar` o que se vê dela. */
export function Bar({ line, bar }: { line: string; bar: string }) {
  return (
    <div className={cn("flex items-center", line)}>
      <Skeleton className={bar} />
    </div>
  );
}

/** Lugar guardado para uma página de lista ou de formulário. */
export function PanelPageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <section className={cn(PANEL_WIDTH, "py-5 lg:py-8")}>
      <p className="sr-only">Carregando…</p>
      <Bar line="h-8" bar="h-6 w-48" />
      <Bar line="h-6" bar="h-4 w-64 max-w-full" />
      <div className="mt-5 border-b">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="border-t py-3">
            <Bar line="h-6" bar="h-4 w-40" />
            <Bar line="h-5" bar="h-3 w-56 max-w-full" />
          </div>
        ))}
      </div>
    </section>
  );
}

interface SectionProps {
  title: string;
  detail?: React.ReactNode;
  /** O que se faz com o que está na seção: fica ao lado do título. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/** Um assunto dentro da página. */
export function Section({ title, detail, actions, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-10 first:mt-0">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="text-lg font-bold text-balance">
            {title}
          </h2>
          {detail && <p className="max-w-prose text-pretty text-muted-foreground">{detail}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

interface EmptyStateProps {
  title: string;
  detail?: React.ReactNode;
  /** O próximo passo, quando existe um. */
  children?: React.ReactNode;
}

/** Nada para mostrar: diz por quê e o que faria aparecer algo. */
export function EmptyState({ title, detail, children }: EmptyStateProps) {
  return (
    <div className="border-y py-8">
      <h2 className="text-lg font-semibold text-balance">{title}</h2>
      {detail && <p className="mt-1 max-w-prose text-pretty text-muted-foreground">{detail}</p>}
      {children && <div className="mt-4 flex flex-wrap gap-3">{children}</div>}
    </div>
  );
}
