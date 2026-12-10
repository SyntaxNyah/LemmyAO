import { beforeEach, describe, expect, test } from "bun:test";
import {
  INPUT_HISTORY_LIMIT,
  clearInputHistory,
  createInputHistoryNavigator,
  inputHistoryEntries,
  recordInputHistory,
} from "../core/inputHistory";

beforeEach(() => clearInputHistory());

describe("input history", () => {
  test("records trimmed, non-blank lines and skips immediate repeats", () => {
    recordInputHistory("ic", "  first  ");
    recordInputHistory("ic", "   ");
    recordInputHistory("ic", "first");
    recordInputHistory("ic", "second");

    expect(inputHistoryEntries("ic")).toEqual(["first", "second"]);
  });

  test("keeps IC and OOC histories separate", () => {
    recordInputHistory("ic", "in character");
    recordInputHistory("ooc", "out of character");

    expect(inputHistoryEntries("ic")).toEqual(["in character"]);
    expect(inputHistoryEntries("ooc")).toEqual(["out of character"]);
  });

  test("keeps only the newest lines", () => {
    for (let i = 0; i < INPUT_HISTORY_LIMIT + 5; i++) recordInputHistory("ooc", `line ${i}`);

    const entries = inputHistoryEntries("ooc");
    expect(entries).toHaveLength(INPUT_HISTORY_LIMIT);
    expect(entries[0]).toBe("line 5");
    expect(entries.at(-1)).toBe(`line ${INPUT_HISTORY_LIMIT + 4}`);
  });
});

describe("input history navigator", () => {
  test("walks older and newer, then restores the live draft", () => {
    recordInputHistory("ic", "first");
    recordInputHistory("ic", "second");
    const navigator = createInputHistoryNavigator("ic");

    expect(navigator.up("draft")).toBe("second");
    expect(navigator.up("draft")).toBe("first");
    expect(navigator.up("draft")).toBe("first"); // oldest stays put
    expect(navigator.down()).toBe("second");
    expect(navigator.down()).toBe("draft");
    expect(navigator.down()).toBeUndefined();
    expect(navigator.browsing).toBe(false);
  });

  test("reset returns to the live draft", () => {
    recordInputHistory("ic", "first");
    recordInputHistory("ic", "second");
    const navigator = createInputHistoryNavigator("ic");

    expect(navigator.up("draft")).toBe("second");
    navigator.reset();
    expect(navigator.browsing).toBe(false);
    expect(navigator.up("another draft")).toBe("second");
    expect(navigator.down()).toBe("another draft");
  });

  test("a connection reset drops a stale cursor", () => {
    recordInputHistory("ooc", "old line");
    const navigator = createInputHistoryNavigator("ooc");
    expect(navigator.up("draft")).toBe("old line");

    clearInputHistory();
    expect(navigator.up("draft")).toBeUndefined();

    recordInputHistory("ooc", "new line");
    expect(navigator.up("draft")).toBe("new line");
  });
});
