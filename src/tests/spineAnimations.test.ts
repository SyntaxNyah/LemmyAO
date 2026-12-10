import { describe, expect, test } from "bun:test";
import {
  animationDurationMs,
  defaultCheckedAnimations,
  findAnimation,
  isLiveTrack,
  readAnimations,
  readLoopStarts,
  resolveAnimation,
  resolveIdle,
  resolveTalkAnimation,
  validLoopStart,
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

  test("reads the raw JSON shape (animations keyed by name, events on the clip)", () => {
    // This is how the ShinyColors skeleton files store it. pixi-spine builds
    // that don't declare the event data top-level drop the marker from the
    // parsed timelines, so the raw JSON has to be read as well.
    const skeleton = {
      events: { loop_start: {} },
      animations: {
        anger1: { events: [{ time: 0.9, name: "loop_start" }], bones: { root: {} } },
        wait: { bones: { root: {} } },
        idle: { events: [{ time: 0.2, name: "relay" }] },
      },
    };
    const starts = readLoopStarts(skeleton);
    expect(starts.get("anger1")).toBe(0.9);
    expect(starts.has("wait")).toBe(false);
    expect(starts.has("idle")).toBe(false);
  });

  test("ignores a loop_start at or past the clip's end", () => {
    // A value past the duration would seek the track to its end and complete
    // it instantly — the freeze Luka diagnosed. Runtime data knows durations.
    const skeleton = {
      animations: [
        { name: "anger1", duration: 2, timelines: [{ events: [{ time: 2.4, data: { name: "loop_start" } }] }] },
        { name: "dance", duration: 2, timelines: [{ events: [{ time: 2, data: { name: "loop_start" } }] }] },
        { name: "smile1", duration: 2, timelines: [{ events: [{ time: 0.8, data: { name: "loop_start" } }] }] },
      ],
    };
    const starts = readLoopStarts(skeleton);
    expect(starts.has("anger1")).toBe(false);
    expect(starts.has("dance")).toBe(false);
    expect(starts.get("smile1")).toBe(0.8);
  });

  test("tolerates missing or malformed data", () => {
    expect(readLoopStarts(null).size).toBe(0);
    expect(readLoopStarts({}).size).toBe(0);
    expect(readLoopStarts({ animations: [null, { name: "", timelines: "nope" }] }).size).toBe(0);
    expect(readLoopStarts({ animations: { bad: "nope" } }).size).toBe(0);
  });
});

describe("validLoopStart", () => {
  test("accepts points inside the clip", () => {
    expect(validLoopStart(0, 2)).toBe(0);
    expect(validLoopStart(0.5, 2)).toBe(0.5);
    expect(validLoopStart(1.999, 2)).toBe(1.999);
    // Without a known duration (raw JSON merge) the point is trusted.
    expect(validLoopStart(1.5, 0)).toBe(1.5);
  });

  test("rejects missing, negative, non-finite and end-of-clip points", () => {
    expect(validLoopStart(undefined, 2)).toBeUndefined();
    expect(validLoopStart(-0.5, 2)).toBeUndefined();
    expect(validLoopStart(Number.NaN, 2)).toBeUndefined();
    expect(validLoopStart(Number.POSITIVE_INFINITY, 2)).toBeUndefined();
    expect(validLoopStart(2, 2)).toBeUndefined();
    expect(validLoopStart(2.4, 2)).toBeUndefined();
  });
});

describe("defaultCheckedAnimations", () => {
  test("checks wait, else the first animation", () => {
    expect(defaultCheckedAnimations(ANIMATIONS)).toEqual(["wait"]);
    expect(defaultCheckedAnimations([{ name: "idle", duration: 1 }])).toEqual(["idle"]);
    expect(defaultCheckedAnimations([])).toEqual([]);
  });
});

describe("resolveIdle", () => {
  test("prefers wait, then idle, then the first animation", () => {
    const mixed = [
      { name: "action", duration: 1 },
      { name: "Idle", duration: 1 },
      { name: "wait", duration: 1 },
    ];
    expect(resolveIdle(mixed)).toBe("wait");
    expect(resolveIdle([{ name: "action", duration: 1 }, { name: "Idle", duration: 1 }])).toBe("Idle");
    expect(resolveIdle([{ name: "action", duration: 1 }])).toBe("action");
    expect(resolveIdle([])).toBeNull();
  });

  test("recognizes Trickcal's Idle_1/Idle_2 variants", () => {
    const trickcal = [
      { name: "Angry_1", duration: 1 },
      { name: "Idle_1", duration: 2 },
      { name: "Idle_2", duration: 2 },
    ];
    expect(resolveIdle(trickcal)).toBe("Idle_1");
    expect(resolveIdle([{ name: "Angry_1", duration: 1 }, { name: "Idle_2", duration: 2 }])).toBe("Idle_2");
  });
});

describe("isLiveTrack", () => {
  const clip = { name: "wait", duration: 2 };

  test("a looping track never ends, even long past one clip length", () => {
    expect(isLiveTrack({ loop: true, trackTime: 99, animation: clip })).toBe(true);
    expect(isLiveTrack({ loop: true, trackTime: 0, animation: clip })).toBe(true);
  });

  test("one-shots are live only inside their clip", () => {
    expect(isLiveTrack({ loop: false, trackTime: 1, animation: clip })).toBe(true);
    expect(isLiveTrack({ loop: false, trackTime: 2, animation: clip })).toBe(false);
    expect(isLiveTrack({ loop: false, trackTime: 2.5, animation: clip })).toBe(false);
  });

  test("paused, missing and durationless tracks", () => {
    expect(isLiveTrack(null)).toBe(false);
    expect(isLiveTrack(undefined)).toBe(false);
    expect(isLiveTrack({ loop: true, timeScale: 0, animation: clip })).toBe(false);
    expect(isLiveTrack({ loop: false, animation: { name: "pose", duration: 0 } })).toBe(true);
  });
});
