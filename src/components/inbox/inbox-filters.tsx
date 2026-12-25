"use client";

import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/select";
import {
  ConversationCategory,
  ConversationPriority,
  ConversationStatus,
} from "@/generated/prisma/enums";
import { inboxLink, type InboxPlace } from "./inbox-place";
import { CATEGORY_LABELS, PRIORITY_LABELS, SITUATION_LABELS } from "./labels";

export function InboxFilters({ place }: { place: InboxPlace }) {
  const router = useRouter();
  const [isMoving, startMoving] = useTransition();
  const filter = (changes: InboxPlace) =>
    startMoving(() => router.push(inboxLink({ ...place, pages: 1, ...changes })));

  return (
    <div
      role="group"
      aria-label="Filtrar conversas"
      className={cn("grid grid-cols-2 gap-2 transition-opacity", isMoving && "opacity-60")}
    >
      <Filter
        label="Situação"
        all="Todas as abertas"
        labels={SITUATION_LABELS}
        options={Object.values(ConversationStatus)}
        value={place.status}
        onChange={(status) => filter({ status })}
        className="col-span-2"
      />
      <Filter
        label="Categoria"
        all="Categoria"
        labels={CATEGORY_LABELS}
        options={Object.values(ConversationCategory)}
        value={place.category}
        onChange={(category) => filter({ category })}
      />
      <Filter
        label="Prioridade"
        all="Prioridade"
        labels={PRIORITY_LABELS}
        options={Object.values(ConversationPriority)}
        value={place.priority}
        onChange={(priority) => filter({ priority })}
      />
    </div>
  );
}

interface FilterProps<Option extends string> {
  label: string;
  all: string;
  labels: Record<Option, string>;
  options: Option[];
  value: Option | undefined;
  onChange: (value: Option | undefined) => void;
  className?: string;
}

const Filter = <Option extends string>({
  label,
  all,
  labels,
  options,
  value,
  onChange,
  className,
}: FilterProps<Option>) => (
  <Select
    aria-label={label}
    className={className}
    value={value ?? ""}
    onChange={(event) => onChange((event.target.value || undefined) as Option | undefined)}
  >
    <option value="">{all}</option>
    {options.map((option) => (
      <option key={option} value={option}>
        {labels[option]}
      </option>
    ))}
  </Select>
);
