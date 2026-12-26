import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import * as z from "zod/mini";
import { whenReplaced } from "@/components/api/version";
import { tabStorage } from "@/components/tab-storage";
import { useOnLeave } from "@/components/use-on-leave";
import { BLANK, draftSchema, type Draft } from "./draft";

const answers = z.object({
  draft: draftSchema,
  /** O nome é de quem confirmou o celular. Confirmado outro número, o campo recomeça vazio. */
  typed: z.object({ phone: z.nullable(z.string()), name: z.string() }),
});
type Answers = z.infer<typeof answers>;

const START: Answers = { draft: BLANK, typed: { phone: null, name: "" } };

const keyOf = (slug: string): string => `agendaia-escolhas:${slug}`;
const returned = new Map<string, Answers | null>();

/** O que a página anterior guardou. Sai da aba assim que é lido: vale para uma volta só. */
function takeBack(slug: string): Answers | null {
  const known = returned.get(slug);
  if (known !== undefined) return known;
  const text = tabStorage.read(keyOf(slug));
  tabStorage.write(keyOf(slug), null);
  const kept = text === null ? null : (answers.safeParse(JSON.parse(text)).data ?? null);
  returned.set(slug, kept);
  return kept;
}

const neverChanges = () => () => {};

/**
 * As respostas de quem está marcando. Uma versão nova do sistema troca a página no meio do
 * caminho, e a pessoa continua de onde estava.
 */
export function useDraft(slug: string, visitorPhone: string | null) {
  const kept = useSyncExternalStore(
    neverChanges,
    () => takeBack(slug),
    () => null,
  );
  const [edited, setEdited] = useState<Answers | null>(null);
  const current = edited ?? kept ?? START;
  const { draft, typed } = current;
  const change = (next: (last: Answers) => Partial<Answers>) =>
    setEdited((last) => {
      const base = last ?? current;
      return { ...base, ...next(base) };
    });

  const keep = useEffectEvent(() => tabStorage.write(keyOf(slug), JSON.stringify(current)));
  useEffect(() => whenReplaced(() => keep()), []);
  // O Next guarda a página escondida. Quem sai depois de marcar volta para uma ficha em branco,
  // e não para "Horário marcado" de um horário que pode já ter sido cancelado.
  useOnLeave(() => {
    const last = edited ?? takeBack(slug) ?? START;
    returned.set(slug, null);
    setEdited(last.draft.done ? { ...last, draft: BLANK } : last);
  });

  return {
    draft,
    setDraft: (update: (last: Draft) => Draft) => change((last) => ({ draft: update(last.draft) })),
    name: typed.phone === visitorPhone ? typed.name : "",
    setName: (name: string) => change(() => ({ typed: { phone: visitorPhone, name } })),
  };
}
