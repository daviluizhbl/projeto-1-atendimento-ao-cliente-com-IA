/** Faixa semiaberta: inclui `start`, não inclui `end`. Serve para minutos do dia e instantes. */
export interface Range {
  start: number;
  end: number;
}

export const overlaps = (a: Range, b: Range): boolean => a.start < b.end && b.start < a.end;

export const contains = (outer: Range, inner: Range): boolean =>
  outer.start <= inner.start && inner.end <= outer.end;

/** Em ordem, com as que se tocam ou se sobrepõem emendadas em uma só. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of ranges.filter(isNotEmpty).sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/** O que está nas duas listas ao mesmo tempo. */
export const intersectRanges = (a: readonly Range[], b: readonly Range[]): Range[] =>
  mergeRanges(
    a.flatMap((x) =>
      b.map((y) => ({ start: Math.max(x.start, y.start), end: Math.min(x.end, y.end) })),
    ),
  );

/** O que sobra de `ranges` depois de tirar `removed`. */
export function subtractRanges(ranges: readonly Range[], removed: readonly Range[]): Range[] {
  const holes = mergeRanges(removed);
  return mergeRanges(ranges).flatMap((range) => {
    const inside = holes.filter((hole) => overlaps(hole, range));
    // O que sobra fica entre o fim de um buraco e o começo do seguinte.
    const starts = [range.start, ...inside.map(({ end }) => end)];
    const ends = [...inside.map(({ start }) => start), range.end];
    return starts.map((start, index) => ({ start, end: ends[index] ?? start })).filter(isNotEmpty);
  });
}

const isNotEmpty = ({ start, end }: Range): boolean => start < end;
