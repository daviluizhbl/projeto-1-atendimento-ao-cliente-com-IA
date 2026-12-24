import { z } from "zod";

/** Do jeito que se digita para o do banco: "(11) 98765-4321" vira "+5511987654321". */
function toE164(typed: string): string {
  const phone = typed.replace(/[\s().-]/g, "");
  // Sem o código do país, é do Brasil: DDD e mais 8 ou 9 números.
  return withNinthDigit(/^[1-9][0-9]{9,10}$/.test(phone) ? `+55${phone}` : phone);
}

/**
 * O WhatsApp ainda identifica muitos celulares brasileiros sem o 9 da frente. Sem devolvê-lo,
 * a mesma pessoa vira dois cadastros. Fixo começa de 2 a 5 e continua com 8 números.
 */
const withNinthDigit = (phone: string): string =>
  phone.replace(/^(?<area>\+55[1-9]{2})(?<number>[6-9][0-9]{7})$/, "$<area>9$<number>");

export const phoneSchema = z
  .string("Informe o telefone com DDD.")
  .transform(toE164)
  .pipe(z.string().regex(/^\+[1-9][0-9]{7,14}$/, "Informe o telefone com DDD."));
