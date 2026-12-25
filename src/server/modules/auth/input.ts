import { z } from "zod";
import { MemberRole } from "@/generated/prisma/enums";
import { id, text } from "@/server/platform/http/fields";

// O que as rotas de acesso e de equipe aceitam.

const email = z
  .string("Informe o e-mail.")
  .trim()
  .toLowerCase()
  .max(254, "E-mail longo demais.")
  .pipe(z.email("Informe um e-mail válido."));

export const loginSchema = z.strictObject({
  email,
  password: z
    .string("Informe sua senha.")
    .min(1, "Informe sua senha.")
    .max(200, "Senha longa demais."),
});

const MIN_PASSWORD = 10;

/** Só tamanho: exigir símbolo e maiúscula leva todo mundo à mesma senha previsível. */
const newPassword = z
  .string(`Use pelo menos ${MIN_PASSWORD} caracteres.`)
  .min(MIN_PASSWORD, `Use pelo menos ${MIN_PASSWORD} caracteres.`)
  .max(200, "Senha longa demais.");

/** O que veio no link do e-mail. */
const token = z.string("Link inválido.").min(1, "Link inválido.").max(100, "Link inválido.");

export const resetRequestBody = z.strictObject({ email });
export const resetBody = z.strictObject({ token, password: newPassword });

export const inviteTokenBody = z.strictObject({ token });
export const acceptInviteBody = z.strictObject({
  token,
  /** Só de quem ainda não tem conta. */
  name: text(80, "Informe seu nome.").optional(),
  password: newPassword.optional(),
});

export const switchBody = z.strictObject({ tenantId: id });

const accessFields = {
  role: z.enum(MemberRole, "Escolha o papel."),
  /** Quem esta pessoa é na agenda, se ela atende. */
  professionalId: id.nullable(),
  /** Só faz diferença para a equipe: dono e administrador já veem todas. */
  canViewAllSchedules: z.boolean(),
};

export const inviteBody = z.strictObject({ email, ...accessFields });
/** Só o que mudou: uma tela aberta há tempo não devolve o acesso que outra acabou de tirar. */
export const memberChanges = z.strictObject({ ...accessFields, active: z.boolean() }).partial();
