import { cn } from "cn";
import { Check, Minus, TriangleAlert } from "lucide-react";

export interface StatusItem {
  name: string;
  detail?: string;
  /** `off` é escolha de quem instalou; `problem` precisa de alguém. */
  state: "ok" | "off" | "problem";
  text: string;
}

const ICONS = { ok: Check, off: Minus, problem: TriangleAlert };

export const StatusList = ({ items }: { items: StatusItem[] }) => (
  <dl className="divide-y border-y">
    {items.map(({ name, detail, state, text }) => {
      const Icon = ICONS[state];
      return (
        <div key={name} className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-2">
          <dt>
            {name}
            {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
          </dt>
          <dd
            className={cn(
              "flex items-start gap-2",
              state === "ok" && "font-semibold",
              state === "off" && "text-muted-foreground",
            )}
          >
            <Icon size={18} className="mt-0.75 shrink-0" />
            <span
              className={cn(
                state === "problem" &&
                  "rounded-sm bg-highlight px-1.5 font-semibold text-highlight-foreground",
              )}
            >
              {text}
            </span>
          </dd>
        </div>
      );
    })}
  </dl>
);
