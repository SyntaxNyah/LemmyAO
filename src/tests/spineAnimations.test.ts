import { describe, expect, test } from "bun:test";
import {
  animationDurationMs,
  defaultCheckedAnimations,
  findAnimation,
  readAnimations,
  readLoopStarts,
  resolveAnimation,
  resolveTalkAnimation,
  type SpineAnimation,
} from "../spine/animations";

// Shaped like the ShinyColors skeletons: wait variants plus lip-sync clips.
const ANIMATIONS: SpineAnimation[] = [
  { name: "wait", duration: 3.5 },
  { name: "wait1", duration: 2 },
  { name: "lip_wait", duration: 1.2 },
  { name: "smile1", duration: 0.8 },
];

describe("readAnimations", () => {
  test("keeps names and durations from a parsed skeleton", () => {
    const skeleton = { animations: [{ name: "wait", duration: 1.5 }, { name: "talk" }] };
    expect(readAnimations(skeleton)).toEqual([
      { name: "wait", duration: 1.5 },
      { name: "talk", duration: 0 },
    ]);
  });

  test("tolerates missing or malformed lists", () => {
    expect(readAnimations(null)).toEqual([]);
    expect(readAnimations({})).toEqual([]);
    expect(readAnimations({ animations: "nope" })).toEqual([]);
  });
});

describe("findAnimation", () => {
  test("matches exactly or by the anim stem, case-insensitively", () => {
    expect(findAnimation(ANIMATIONS, "SMILE1")).toBe("smile1");
    expect(findAnimation(ANIMATIONS, "smile1.png")).toBe("smile1");
    expect(findAnimation(ANIMATIONS, "wait")).toBe("wait");
  });

  test("has no fallbacks (a preanim that isn't authored is skipped)", () => {
    expect(findAnimation(ANIMATIONS, "objection")).toBeNull();
    expect(findAnimation(ANIMATIONS, "")).toBeNull();
    expect(findAnimation(ANIMATIONS, null)).toBeNull();
  });
});

describe("resolveAnimation", () => {
  test("prefers the emote's animation", () => {
    expect(resolveAnimation(ANIMATIONS, "smile1")).toBe("smile1");
  });

  test("falls back to wait, then to the first animation", () => {
    expect(resolveAnimation(ANIMATIONS, "objection")).toBe("wait");
    expect(resolveAnimation([{ name: "idle", duration: 1 }], "objection")).toBe("idle");
    expect(resolveAnimation([], "objection")).toBeNull();
  });
});

describe("resolveTalkAnimation", () => {
  test("finds the speech clip by its common names", () => {
    expect(resolveTalkAnimation(ANIMATIONS)).toBe("lip_wait");
    expect(resolveTalkAnimation([{ name: "Talk", duration: 1 }])).toBe("Talk");
    expect(resolveTalkAnimation([{ name: "talking", duration: 1 }])).toBe("talking");
    expect(resolveTalkAnimation([{ name: "wait", duration: 1 }])).toBeNull();
  });
});

describe("animationDurationMs", () => {
  test("reports the authored length in ms", () => {
    expect(animationDurationMs(ANIMATIONS, "wait")).toBe(3500);
    expect(animationDurationMs(ANIMATIONS, "smile1")).toBe(800);
    expect(animationDurationMs(ANIMATIONS, "missing")).toBe(0);
    expect(animationDurationMs(ANIMATIONS, null)).toBe(0);
  });
});

describe("readLoopStarts", () => {
  test("reads the first loop_start event time per animation", () => {
    const skeleton = {
      animations: [
        { name: "dance", timelines: [{ events: [{ time: 0.5, data: { name: "loop_start" } }] }] },
        { name: "wait", timelines: [] },
        {
          name: "smile1",
          timelines: [
            { rotate: [] as number[] },
            { events: [{ time: 1, data: { name: "relay" } }, { time: 2.3333, data: { name: "loop_start" } }] },
          ],
        },
      ],
    };
    const starts = readLoopStarts(skeleton);
    expect(starts.get("dance")).toBe(0.5);
    expect(starts.get("smile1")).toBe(2.3333);
    expect(starts.has("wait")).toBe(false);
  });

  test("tolerates missing or malformed data", () => {
    expect(readLoopStarts(null).size).toBe(0);
    expect(readLoopStarts({}).size).toBe(0);
    expect(readLoopStarts({ animations: [null, { name: "", timelines: "nope" }] }).size).toBe(0);
  });
});

describe("defaultCheckedAnimations", () => {
  test("checks wait, else the first animation", () => {
    expect(defaultCheckedAnimations(ANIMATIONS)).toEqual(["wait"]);
    expect(defaultCheckedAnimations([{ name: "idle", duration: 1 }])).toEqual(["idle"]);
    expect(defaultCheckedAnimations([])).toEqual([]);
  });
});
