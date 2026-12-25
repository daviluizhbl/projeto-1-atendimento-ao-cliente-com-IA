"use client";

import { useState } from "react";
import { Field } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Dá para ver o que se digita, em vez de digitar duas vezes às cegas. */
export function NewPasswordField({ label }: { label: string }) {
  const [isVisible, setIsVisible] = useState(false);
  const action = isVisible ? "Esconder" : "Mostrar";
  return (
    <Field label={label} name="password" hint="Pelo menos 10 caracteres.">
      {(control) => (
        <div className="relative">
          <Input
            {...control}
            type={isVisible ? "text" : "password"}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            className="pr-24"
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${action} senha`}
            onClick={() => setIsVisible(!isVisible)}
            className="absolute top-0.5 right-0.5 px-3"
          >
            {action}
          </Button>
        </div>
      )}
    </Field>
  );
}
