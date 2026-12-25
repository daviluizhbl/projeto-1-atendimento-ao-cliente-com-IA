import { formatPhone } from "@/lib/format";

/** No celular, o toque já liga. */
export const PhoneLink = ({ phone }: { phone: string }) => (
  <a href={`tel:${phone}`} className="font-semibold whitespace-nowrap underline underline-offset-4">
    {formatPhone(phone)}
  </a>
);
