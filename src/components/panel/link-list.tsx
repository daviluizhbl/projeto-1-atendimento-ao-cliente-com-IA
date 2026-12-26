import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";

/** Lista em que cada linha inteira leva a outra página. */
export const LinkList = ({ className, ...props }: React.ComponentProps<"ul">) => (
  // `role` explícito: sem marcador, o Safari deixa de anunciar a lista como lista.
  <ul role="list" className={cn("divide-y border-y", className)} {...props} />
);

interface LinkRowProps<Href extends string> {
  href: Route<Href>;
  title: string;
  detail?: React.ReactNode;
  /** À direita: um preço, uma situação. */
  aside?: React.ReactNode;
  className?: string;
}

export const LinkRow = <Href extends string>({
  href,
  title,
  detail,
  aside,
  className,
}: LinkRowProps<Href>) => (
  <li
    className={cn(
      "relative flex items-center gap-4 px-2 py-3 transition-colors hover:bg-muted",
      className,
    )}
  >
    <div className="min-w-0 flex-1">
      <Link
        href={href}
        className="font-semibold wrap-anywhere -outline-offset-2 after:absolute after:inset-0"
      >
        {title}
      </Link>
      {detail && (
        <p className="text-sm text-pretty wrap-anywhere text-muted-foreground">{detail}</p>
      )}
    </div>
    {aside && <div className="shrink-0 text-right tabular-nums">{aside}</div>}
    <ChevronRight size={20} className="shrink-0 text-muted-foreground" />
  </li>
);
