import { describe, expect, test } from "bun:test";
import { splitICMessage } from "../core/messageSplit";
import { ICQueue } from "../core/icQueue";

describe("IC message splitting", () => {
  test("short messages pass through unchanged", () => {
    expect(splitICMessage("hello", 250)).toEqual(["hello"]);
    expect(splitICMessage("", 250)).toEqual([""]);
  });

  test("long messages are cut at the limit without losing text", () => {
    const message = "a".repeat(500);
    const parts = splitICMessage(message, 250);
    expect(parts).toEqual(["a".repeat(250), "a".repeat(250)]);
    expect(parts.join("")).toBe(message);
  });

  test("cuts prefer a nearby word boundary", () => {
    const message = `${"word ".repeat(60)}end`;
    const parts = splitICMessage(message, 100);
    expect(parts.every((part) => part.length <= 100)).toBe(true);
    expect(parts.join("")).toBe(message);
    expect(parts[0].endsWith(" ")).toBe(true);
  });

  test("does not split an inline pause command", () => {
    const message = `${"a".repeat(248)}\\p500tail`;
    const parts = splitICMessage(message, 250);
    expect(parts.join("")).toBe(message);
    expect(parts.some((part) => part.endsWith("\\"))).toBe(false);
    expect(parts[1].startsWith("\\p500")).toBe(true);
  });

  test("counts code points instead of cutting surrogate pairs", () => {
    const emoji = String.fromCodePoint(0x1f600);
    const message = emoji.repeat(300);
    const parts = splitICMessage(message, 250);
    expect(parts).toEqual([emoji.repeat(250), emoji.repeat(50)]);
  });
});

describe("outgoing IC queue", () => {
  test("sends immediately, then spaces later parts", async () => {
    const sent: string[] = [];
    const queue = new ICQueue<string>((item) => sent.push(item));
    queue.enqueue(["one", "two", "three"], 5);
    expect(sent).toEqual(["one"]);
    expect(queue.pending).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toEqual(["one", "two", "three"]);
    expect(queue.pending).toBe(0);
  });

  test("separate messages don't inherit the split delay", () => {
    const sent: string[] = [];
    const queue = new ICQueue<string>((item) => sent.push(item));
    queue.enqueue(["first"], 5000);
    queue.enqueue(["second"], 5000);
    expect(sent).toEqual(["first", "second"]);
    expect(queue.pending).toBe(0);
  });

  test("clear cancels the rest", async () => {
    const sent: string[] = [];
    const queue = new ICQueue<string>((item) => sent.push(item));
    queue.enqueue(["one", "two"], 5);
    queue.clear();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toEqual(["one"]);
  });
});
