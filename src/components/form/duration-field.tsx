"use client";

import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { savedText } from "./edits";
import { Field, type FieldFrame } from "./fields";
import { UNIT_SUFFIX } from "./read";

const UNITS = [
  { name: "minutos", minutes: 1 },
  { name: "horas", minutes: 60 },
  { name: "dias", minutes: 24 * 60 },
];

/** A maior unidade em que o prazo é inteiro e plural: 1.440 minutos são 24 horas. */
export const unitFor = (total: number): number =>
  UNITS.findLast(({ minutes }) => total >= 2 * minutes && total % minutes === 0)?.minutes ?? 1;

interface DurationFieldProps extends FieldFrame {
  name: string;
  /** Em minutos. */
  defaultValue: number;
}

/** Um prazo: quantos minutos, horas ou dias. Lê-se com `durationOf`. */
export function DurationField({ label, name, defaultValue, ...frame }: DurationFieldProps) {
  const unit = unitFor(defaultValue);
  return (
    <Field label={label} name={name} {...frame}>
      {(control) => (
        <div className="flex gap-2">
          <Input
            {...control}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={defaultValue / unit}
            {...savedText({ defaultValue: defaultValue / unit })}
            className="w-24"
          />
          <Select
            name={name + UNIT_SUFFIX}
            aria-label={`Unidade de ${label.toLowerCase()}`}
            defaultValue={unit}
            {...savedText({ defaultValue: unit })}
            className="w-36"
          >
            {UNITS.map(({ name: unitName, minutes }) => (
              <option key={minutes} value={minutes}>
                {unitName}
              </option>
            ))}
          </Select>
        </div>
      )}
    </Field>
  );
}
