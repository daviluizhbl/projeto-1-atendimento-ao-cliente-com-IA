// Quem é quem: a pessoa do simulador e os cadastros que o AgendaIA fez dela.

import type { Admin } from "./database.ts";
import type { Person } from "./person.ts";
import type { Shop } from "./shop.ts";

export class People {
  readonly all: Person[] = [];
  readonly #admin: Admin;
  readonly #shop: Shop;

  constructor(admin: Admin, shop: Shop) {
    this.#admin = admin;
    this.#shop = shop;
  }

  async ofCustomer(id: string): Promise<Person | null> {
    const customer = await this.#admin.customer.findUnique({
      where: { id },
      select: { phone: true, whatsappUserId: true },
    });
    if (!customer) return null;
    const { phone, whatsappUserId } = customer;
    return (
      this.all.find(
        ({ digits, userId }) =>
          `+${digits}` === phone || (userId !== null && userId === whatsappUserId),
      ) ?? null
    );
  }

  /** Mais de um se ela apareceu ora com o telefone, ora só com o nome de usuário. */
  async customersOf({ digits, userId }: Person): Promise<string[]> {
    const found = await this.#admin.customer.findMany({
      where: {
        tenantId: this.#shop.id,
        OR: [{ phone: `+${digits}` }, ...(userId ? [{ whatsappUserId: userId }] : [])],
      },
      select: { id: true },
    });
    return found.map(({ id }) => id);
  }
}
