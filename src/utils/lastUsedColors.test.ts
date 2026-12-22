import { beforeEach, describe, expect, it } from "vitest";
import {
  getLastColorForType,
  rememberLastColorForType,
  resetLastColorsForTests,
} from "./lastUsedColors";

beforeEach(resetLastColorsForTests);

describe("last used colors", () => {
  it("keeps only the latest color of each measurement type", () => {
    rememberLastColorForType("line", "#111111");
    rememberLastColorForType("polygon", "#222222");
    rememberLastColorForType("line", "#333333");

    expect(getLastColorForType("line")).toBe("#333333");
    expect(getLastColorForType("polygon")).toBe("#222222");
    expect(getLastColorForType("count")).toBeUndefined();
  });

  it("forgets one type when its color is reset to the default", () => {
    rememberLastColorForType("line", "#111111");
    rememberLastColorForType("polygon", "#222222");

    rememberLastColorForType("line", null);

    expect(getLastColorForType("line")).toBeUndefined();
    expect(getLastColorForType("polygon")).toBe("#222222");
  });

  it.each(["", "red", "#abc", "#12345g"])("ignores %j and keeps the previous color", (invalid) => {
    rememberLastColorForType("line", "#111111");
    rememberLastColorForType("line", invalid);
    expect(getLastColorForType("line")).toBe("#111111");
  });
});
