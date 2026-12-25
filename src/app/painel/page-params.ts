import "server-only";
import { notFound } from "next/navigation";
import { NotFoundError } from "@/server/platform/errors";
import { idParams } from "@/server/platform/http/fields";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export type IdParams = Promise<{ id: string }>;

/** O ID do endereço. Um que nem parece ID é página que não existe. */
export async function idFrom(params: IdParams): Promise<string> {
  const { data } = idParams.safeParse(await params);
  return data ? data.id : notFound();
}

/** O que não existe, ou é de outro negócio, vira "página não encontrada", e não erro. */
export const orNotFound = <Data>(reading: Promise<Data>): Promise<Data> =>
  reading.catch((error: unknown) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
