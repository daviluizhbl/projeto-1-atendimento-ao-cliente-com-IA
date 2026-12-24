import { describe, expect, it } from "vitest";
import { contains, intersectRanges, mergeRanges, overlaps, subtractRanges } from "./ranges";

/** "9-12 13-18" vira [{ start: 9, end: 12 }, { start: 13, end: 18 }]. */
const ranges = (text: string) =>
  text
    .split(" ")
    .filter(Boolean)
    .map((pair) => {
      const [start = 0, end = 0] = pair.split("-").map(Number);
      return { start, end };
    });

describe("overlaps e contains", () => {
  it("faixas que só se encostam não se sobrepõem", () => {
    expect(overlaps({ start: 9, end: 10 }, { start: 10, end: 11 })).toBe(false);
    expect(overlaps({ start: 9, end: 11 }, { start: 10, end: 12 })).toBe(true);
  });

  it("uma faixa cabe em outra igual a ela", () => {
    expect(contains({ start: 9, end: 10 }, { start: 9, end: 10 })).toBe(true);
    expect(contains({ start: 9, end: 10 }, { start: 9, end: 11 })).toBe(false);
  });
});

describe("mergeRanges", () => {
  it.each([
    { input: "13-18 9-12", output: "9-12 13-18", why: "ordena" },
    { input: "9-12 12-18", output: "9-18", why: "emenda as que se encostam" },
    { input: "9-18 10-11", output: "9-18", why: "engole a que está dentro" },
    { input: "9-9 10-11 14-13", output: "10-11", why: "descarta faixa vazia ou invertida" },
  ])("$why", ({ input, output }) => {
    expect(mergeRanges(ranges(input))).toEqual(ranges(output));
  });

  it("não altera a lista recebida", () => {
    const original = ranges("9-12 11-18");
    mergeRanges(original);
    expect(original).toEqual(ranges("9-12 11-18"));
  });
});

describe("intersectRanges", () => {
  it.each([
    { a: "8-20", b: "9-12 13-18", output: "9-12 13-18" },
    { a: "9-12 13-18", b: "10-14", output: "10-12 13-14" },
    { a: "9-12", b: "12-18", output: "" },
    { a: "", b: "9-18", output: "" },
  ])("$a com $b dá [$output]", ({ a, b, output }) => {
    expect(intersectRanges(ranges(a), ranges(b))).toEqual(ranges(output));
  });
});

describe("subtractRanges", () => {
  it.each([
    { from: "9-18", removed: "12-13", output: "9-12 13-18", why: "buraco no meio" },
    { from: "9-18", removed: "8-10 17-19", output: "10-17", why: "buraco nas pontas" },
    { from: "9-18", removed: "8-19", output: "", why: "buraco maior que a faixa" },
    { from: "9-18", removed: "", output: "9-18", why: "nada a tirar" },
    { from: "9-12 13-18", removed: "11-14", output: "9-11 14-18", why: "buraco sobre duas faixas" },
    { from: "9-18", removed: "10-12 11-13 13-14", output: "9-10 14-18", why: "buracos emendados" },
    { from: "9-12 12-18", removed: "18-19 8-9", output: "9-18", why: "buraco só encostado" },
  ])("$why", ({ from, removed, output }) => {
    expect(subtractRanges(ranges(from), ranges(removed))).toEqual(ranges(output));
  });
});
