// O relógio do processo inteiro. O AgendaIA recebe a hora por parâmetro quase sempre, mas o Prisma
// preenche `created_at` com `new Date()`: sem isto, um mês simulado ficaria com datas de hoje.

const RealDate = globalThis.Date;
let read = (): number => RealDate.now();

/**
 * O `Date` de verdade, só que sem argumento ele dá a hora daqui. Precisa ser o mesmo objeto por
 * baixo, e não uma classe filha: a biblioteca de fuso lista os métodos de `Date.prototype`, e em
 * uma filha não acharia nenhum. O fuso do negócio viraria UTC sem erro nenhum.
 */
const VirtualDate = new Proxy(RealDate, {
  construct: (target, parts, caller) =>
    Reflect.construct(target, parts.length === 0 ? [read()] : parts, caller) as Date,
  apply: () => new RealDate(read()).toString(),
  get: (target, key) => (key === "now" ? () => read() : (Reflect.get(target, key) as unknown)),
});

/** Daqui em diante, `new Date()` e `Date.now()` dizem a hora que `setClock` mandar olhar. */
export function installVirtualDate(): void {
  globalThis.Date = VirtualDate;
}

export const setClock = (clock: () => number): void => {
  read = clock;
};
