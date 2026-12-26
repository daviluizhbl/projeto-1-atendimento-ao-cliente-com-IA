import { hasEdits } from "@/components/form/edits";
import { APP_VERSION } from "@/lib/app-version";

// Com uma versão nova no ar, o Next não atualiza a página aberta: ele a troca inteira, e o que só
// existe na tela se perde. A API conta em cada resposta que versão é a dela, e a troca espera.

let isOld = false;
let isBeingReplaced = false;
let onTheWay = 0;

export function noteVersion(live: string | null): void {
  if (live !== null && live !== APP_VERSION) isOld = true;
}

/** A página é de uma versão que já saiu do ar. */
export const isOutdated = (): boolean => isOld;

/** Um pedido saiu, e só a resposta diz se deu certo. Chame o que volta quando ela chegar. */
export function noteSending(): () => void {
  onTheWay += 1;
  return () => {
    onTheWay -= 1;
  };
}

/** O Next guarda, escondida, a página de onde se saiu. O que ficou nela não segura esta. */
const isOnScreen = (element: Element): boolean => element.getClientRects().length > 0;

/** Um pedido sem resposta, um diálogo, algo não salvo ou um recado que o servidor não repete. */
const hasSomethingToLose = (): boolean =>
  onTheWay > 0 ||
  [...document.querySelectorAll("dialog[open], [data-only-here]")].some(isOnScreen) ||
  hasEdits();

/** O `router.refresh()` de todas as telas: se for para trocar a página, espera nada se perder. */
export function refreshPage(router: { refresh: () => void }): void {
  if (isOld) {
    if (hasSomethingToLose()) return;
    isBeingReplaced = true;
  }
  router.refresh();
}

/** Guarda o que a página nova vai devolver à tela. Quem sai por conta própria não passa por aqui. */
export function whenReplaced(keep: () => void): () => void {
  const run = () => isBeingReplaced && keep();
  window.addEventListener("pagehide", run);
  return () => window.removeEventListener("pagehide", run);
}
