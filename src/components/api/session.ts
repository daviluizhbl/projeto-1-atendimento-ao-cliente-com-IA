// O cookie é um só para todas as abas. Sair, entrar com outra conta ou trocar de negócio em uma
// delas muda a sessão das outras, que continuam mostrando o que era antes.

/** O que a API responde quando a sessão já não é de quem a tela mostra. */
export const SESSION_CHANGED = "session_changed";
/** E, na página pública, quando já passou a hora que dura a confirmação do celular. */
export const VISIT_OVER = "phone_verification_required";

interface Screen {
  /** Quem a tela mostra: a pessoa em um negócio. Vai em cada pedido, e o servidor confere. */
  memberId: string;
  /** O servidor recusou um pedido desta tela: a sessão é de outro. */
  onChanged: () => void;
}

let screen: Screen | null = null;

export const screenMember = (): string | null => screen?.memberId ?? null;
export const reportSessionChanged = (): void => screen?.onChanged();

/** A moldura do painel, que sabe quem entrou, responde pela tela enquanto estiver montada. */
export function ownScreen(owner: Screen): () => void {
  screen = owner;
  return () => {
    if (screen === owner) screen = null;
  };
}

let channel: BroadcastChannel | null | undefined;

/** Um só por aba: quem manda o recado não o recebe de volta. */
const tabs = (): BroadcastChannel | null =>
  (channel ??=
    typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("agendaia-session"));

/** Para chamar logo depois de entrar, sair ou trocar de negócio. */
export const tellOtherTabs = (): void => tabs()?.postMessage(null);

export function onOtherTab(check: () => void): () => void {
  const others = tabs();
  others?.addEventListener("message", check);
  return () => others?.removeEventListener("message", check);
}
