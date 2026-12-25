"use client";

import { Copy, ExternalLink } from "lucide-react";
import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/panel/notices";
import { Button } from "@/components/ui/button";

interface SlugFormProps {
  slug: string;
  /** O endereço da página pública, sem o final que cada negócio escolhe. */
  baseUrl: string;
}

export function SlugForm({ slug, baseUrl }: SlugFormProps) {
  const announce = useAnnounce();
  const request = useRequest();
  const url = baseUrl + slug;

  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => announce("Link copiado."),
      () => announce("O navegador não deixou copiar. Selecione o link e copie."),
    );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-2 font-semibold wrap-anywhere select-all">{url}</p>
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          <Copy size={18} />
          Copiar link
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={url} target="_blank">
            <ExternalLink size={18} />
            Abrir
          </a>
        </Button>
      </div>
      <Form
        request={request}
        onSubmit={(form) =>
          request.send({
            method: "PUT",
            url: "/api/business/slug",
            body: { slug: textOf(form, "slug") },
            onDone: () => announce("Link trocado. O antigo leva ao novo."),
          })
        }
      >
        <TextField
          key={slug}
          label="Final do link"
          name="slug"
          hint="Letras sem acento, números e hífen."
          maxLength={60}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          defaultValue={slug}
        />
        <SubmitRow request={request} label="Trocar link" />
      </Form>
    </div>
  );
}
