"use client";

import { cn } from "cn";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { savedCheck, savedText } from "./edits";
import { useFieldProblem } from "./form";

export interface FieldFrame {
  label: string;
  name?: string;
  /** Uma linha, para o que o nome do campo não explica. */
  hint?: React.ReactNode;
  className?: string;
}

interface Control {
  id: string;
  name: string | undefined;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

/** Nome, explicação e erro de um campo, ligados a ele para quem usa leitor de tela. */
export function Field({
  label,
  name,
  hint,
  className,
  children,
}: FieldFrame & { children: (control: Control) => React.ReactNode }) {
  const id = useId();
  const { error, attempt } = useFieldProblem(name);
  const described = [hint && `${id}-dica`, error && `${id}-erro`].filter(Boolean).join(" ");
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {hint && (
        <p id={`${id}-dica`} className="text-sm text-pretty text-muted-foreground">
          {hint}
        </p>
      )}
      {children({
        id,
        name,
        "aria-invalid": Boolean(error),
        "aria-describedby": described || undefined,
      })}
      {error && (
        <p key={attempt} id={`${id}-erro`} role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

type FieldOf<Element extends React.ElementType> = FieldFrame &
  Omit<React.ComponentProps<Element>, keyof FieldFrame | "id">;

export const TextField = ({ label, name, hint, className, ...input }: FieldOf<typeof Input>) => (
  <Field {...{ label, name, hint, className }}>
    {(control) => <Input {...control} {...savedText(input)} {...input} />}
  </Field>
);

export const TextAreaField = ({
  label,
  name,
  hint,
  className,
  ...textarea
}: FieldOf<typeof Textarea>) => (
  <Field {...{ label, name, hint, className }}>
    {(control) => <Textarea {...control} {...savedText(textarea)} {...textarea} />}
  </Field>
);

export const SelectField = ({
  label,
  name,
  hint,
  className,
  children,
  ...select
}: FieldOf<typeof Select>) => (
  <Field {...{ label, name, hint, className }}>
    {(control) => (
      <Select {...control} {...savedText(select)} {...select}>
        {children}
      </Select>
    )}
  </Field>
);

interface CheckFieldProps extends Omit<React.ComponentProps<"input">, "type"> {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** `radio` para escolher um de um grupo com o mesmo nome. */
  type?: "checkbox" | "radio";
}

/** A linha inteira é clicável: o quadradinho sozinho é pequeno demais para o polegar. */
export function CheckField({
  label,
  hint,
  type = "checkbox",
  className,
  ...input
}: CheckFieldProps) {
  const id = useId();
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-md py-2.5 has-aria-disabled:cursor-default",
        className,
      )}
    >
      <input
        type={type}
        className="mt-0.5 size-5 shrink-0 cursor-pointer accent-primary"
        aria-describedby={hint ? `${id}-dica` : undefined}
        {...savedCheck(input)}
        {...input}
      />
      <span className="min-w-0 wrap-anywhere">
        {label}
        {hint && (
          <span id={`${id}-dica`} className="block text-sm text-pretty text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </label>
  );
}

/** Um grupo de escolhas com um nome só. */
export function FieldGroup({
  label,
  name,
  hint,
  className,
  children,
}: FieldFrame & { children: React.ReactNode }) {
  const id = useId();
  const { error, attempt } = useFieldProblem(name);
  return (
    <fieldset
      className={cn("grid min-w-0 content-start gap-1", className)}
      aria-describedby={error ? `${id}-erro` : undefined}
    >
      <legend className="mb-1 text-base font-semibold">{label}</legend>
      {hint && <p className="text-sm text-pretty text-muted-foreground">{hint}</p>}
      {children}
      {error && (
        <p key={attempt} id={`${id}-erro`} role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
