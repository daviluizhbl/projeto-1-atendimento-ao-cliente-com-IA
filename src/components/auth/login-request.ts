import { callApi } from "@/components/api/call-api";

/** Por que não entrou, separado por onde a mensagem aparece. */
export interface LoginFailure {
  email?: string;
  password?: string;
  /** Do formulário inteiro: não há campo para corrigir. */
  form?: string;
}

/** Tenta entrar. `null` é sucesso: o cookie da sessão já está gravado. */
export async function requestLogin(credentials: {
  email: string;
  password: string;
}): Promise<LoginFailure | null> {
  const { failure } = await callApi({
    method: "POST",
    url: "/api/auth/login",
    body: credentials,
  });
  if (!failure) return null;
  const { email, password } = failure.fields;
  if (email || password) return { email, password };
  // Junto da senha porque é ela que a pessoa redigita, qualquer que seja o campo errado.
  if (failure.code === "invalid_credentials") return { password: failure.message };
  return { form: failure.message };
}
