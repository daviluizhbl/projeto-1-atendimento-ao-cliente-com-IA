import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border font-semibold whitespace-nowrap transition-colors select-none aria-disabled:cursor-progress aria-disabled:opacity-75",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/85",
        // Herdam a cor do texto: servem no papel e na barra escura.
        outline: "border-current/40 hover:bg-current/10",
        ghost: "border-transparent hover:bg-current/10",
        /** Só para o passo que desfaz algo de alguém: cancelar, apagar. */
        destructive: "border-transparent bg-destructive text-background hover:bg-destructive/85",
      },
      // Nada abaixo de 44 px de altura: a equipe usa no celular, em pé.
      size: {
        default: "h-12 px-5 text-base",
        sm: "h-11 px-4 text-sm",
        icon: "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      // O padrão do HTML é "submit": um botão qualquer dentro de um formulário o enviaria.
      {...(!asChild && { type })}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button };
