import { describe, expect, test } from "bun:test";
import { emotePageBounds, emotePageCount, emotePageOf } from "../ui/client/emotePages";

describe("emote pages", () => {
  test("counts whole pages, with at least one", () => {
    expect(emotePageCount(0, 10)).toBe(1);
    expect(emotePageCount(10, 10)).toBe(1);
    expect(emotePageCount(11, 10)).toBe(2);
    expect(emotePageCount(25, 10)).toBe(3);
  });

  test("an unusable page size still makes one-emote pages", () => {
    expect(emotePageCount(3, 0)).toBe(3);
    expect(emotePageCount(3, -5)).toBe(3);
    expect(emotePageOf(2, 0)).toBe(2);
  });

  test("bounds clamp the page to the list", () => {
    expect(emotePageBounds(25, 10, 0)).toEqual({ start: 0, end: 10, page: 0, count: 3 });
    expect(emotePageBounds(25, 10, 2)).toEqual({ start: 20, end: 25, page: 2, count: 3 });
    expect(emotePageBounds(25, 10, 9)).toEqual({ start: 20, end: 25, page: 2, count: 3 });
    expect(emotePageBounds(25, 10, -1)).toEqual({ start: 0, end: 10, page: 0, count: 3 });
    expect(emotePageBounds(0, 10, 0)).toEqual({ start: 0, end: 0, page: 0, count: 1 });
  });

  test("maps an emote to the page that shows it", () => {
    expect(emotePageOf(0, 10)).toBe(0);
    expect(emotePageOf(9, 10)).toBe(0);
    expect(emotePageOf(10, 10)).toBe(1);
    expect(emotePageOf(-3, 10)).toBe(0);
  });
});
