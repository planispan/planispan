import { describe, expect, it } from "vitest";
import { searchEntries, searchEntry, searchKey, type SearchKind } from "./searchIndex";

const entry = (title: string, kind: SearchKind = "measurement", words = "", unavailable?: string) =>
  searchEntry({
    id: `${kind}:${title}`,
    kind,
    title,
    words,
    unavailable,
    target: { type: "page", pageNumber: 1 },
  });

const titles = (query: string, entries: ReturnType<typeof entry>[]) =>
  searchEntries(entries, query).flatMap((group) => group.entries.map(({ title }) => title));

describe("searchKey", () => {
  it("ignores case and accents", () => {
    expect(searchKey("Façade ÁREA")).toBe("facade area");
    expect(searchKey("Wall 12")).toBe("wall 12");
  });
});

describe("searchEntries", () => {
  it("ranks the whole title, its start, a word start, a part of it and its other words", () => {
    const entries = [
      entry("Room", "measurement", "wall"),
      entry("Drywall"),
      entry("North wall"),
      entry("Wall 2"),
      entry("Wall"),
      entry("Door"),
    ];
    expect(titles("wall", entries)).toEqual(["Wall", "Wall 2", "North wall", "Drywall", "Room"]);
  });

  it("needs every word of the query, in any order", () => {
    const entries = [entry("North wall 12"), entry("North door"), entry("Wall 3")];
    expect(titles("12 nor", entries)).toEqual(["North wall 12"]);
    expect(titles("wall north door", entries)).toEqual([]);
  });

  it("finds accented text without accents and the other way round", () => {
    const entries = [entry("Façade"), entry("Medicion 4")];
    expect(titles("facade", entries)).toEqual(["Façade"]);
    expect(titles("medición", entries)).toEqual(["Medicion 4"]);
  });

  it("looks for the start of the other words only, and never for one letter", () => {
    const entries = [entry("Line", "action", "distance length")];
    expect(titles("dist", entries)).toEqual(["Line"]);
    expect(titles("stance", entries)).toEqual([]);
    expect(titles("d", entries)).toEqual([]);
  });

  it("puts the kind with the best match first and keeps its order between equal matches", () => {
    const groups = searchEntries(
      [
        entry("Polygon close sensitivity", "setting"),
        entry("Page 1", "page"),
        entry("Scale", "help"),
        entry("Calibrate", "action", "scale"),
        entry("Scale B", "scale"),
        entry("Scale A", "scale"),
      ],
      "scale",
    );
    expect(groups.map(({ kind }) => kind)).toEqual(["scale", "help", "action"]);
    expect(groups[0]!.entries.map(({ title }) => title)).toEqual(["Scale B", "Scale A"]);
  });

  it("puts an action before the guide topic named after it", () => {
    const entries = [entry("Subtract", "help"), entry("Subtract area", "action")];
    expect(titles("subtract", entries)).toEqual(["Subtract area", "Subtract"]);
  });

  it("prefers part of the query in the title to all of it in the other words", () => {
    const entries = [
      entry("Check scale", "action", "compare a distance with the scale"),
      entry("Compare", "action", "compare the plan with another"),
    ];
    expect(titles("compare with", entries)).toEqual(["Compare", "Check scale"]);
  });

  it("lists what cannot be opened now after the equal matches that can", () => {
    const entries = [entry("Copy", "action", "", "Select first"), entry("Copy", "action")];
    const [group] = searchEntries(entries, "copy");
    expect(group!.entries.map(({ unavailable }) => unavailable)).toEqual([
      undefined,
      "Select first",
    ]);
  });

  it("keeps everything, by kind, without a query", () => {
    const groups = searchEntries([entry("B", "page"), entry("A", "action")], "  ");
    expect(groups.map(({ kind }) => kind)).toEqual(["action", "page"]);
  });
});
