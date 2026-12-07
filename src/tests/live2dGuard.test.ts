import { beforeEach, describe, expect, test } from "bun:test";
import { settings, reloadSettings, setSetting } from "../core/settings";
import { state } from "../core/state";
import {
  applyLive2dCrashFallback,
  armLive2dGuard,
  disableLive2dAfterFailure,
  disarmLive2dGuard,
  live2dCrashMarkerSet,
} from "../spine/guard";

beforeEach(() => {
  localStorage.clear();
  reloadSettings();
  state.icLog.splice(0, state.icLog.length);
});

describe("Live2D crash guard", () => {
  test("the crash marker arms and disarms explicitly", () => {
    expect(live2dCrashMarkerSet()).toBe(false);
    armLive2dGuard();
    expect(live2dCrashMarkerSet()).toBe(true);
    expect(localStorage.getItem("live2dGuard")).toBe("1");
    disarmLive2dGuard();
    expect(live2dCrashMarkerSet()).toBe(false);
  });

  test("a marker left by a dead session starts the client with Live2D off", () => {
    localStorage.setItem("live2dGuard", "1");
    expect(applyLive2dCrashFallback()).toBe(true);
    expect(settings.live2d).toBe(false);
    expect(localStorage.getItem("live2d")).toBe("false");
    expect(live2dCrashMarkerSet()).toBe(false);
    const notice = state.icLog.at(-1);
    expect(notice).toMatchObject({ kind: "notice" });
    expect(String((notice as { text?: string }).text)).toContain("previous session");
  });

  test("without a marker nothing changes", () => {
    expect(applyLive2dCrashFallback()).toBe(false);
    expect(settings.live2d).toBe(true);
  });

  test("an explicit opt-out is never overwritten", () => {
    setSetting("live2d", false);
    localStorage.setItem("live2dGuard", "1");
    expect(applyLive2dCrashFallback()).toBe(false);
    expect(settings.live2d).toBe(false);
    // The stale marker is still cleared, so a later enable is not misread.
    expect(live2dCrashMarkerSet()).toBe(false);
  });

  test("a live WebGL failure turns rendering off and broadcasts it", () => {
    armLive2dGuard();
    const reasons: string[] = [];
    const listener = (event: Event) => reasons.push(String((event as CustomEvent).detail));
    window.addEventListener("live2d:disabled", listener);
    disableLive2dAfterFailure("the graphics context was lost");
    window.removeEventListener("live2d:disabled", listener);

    expect(settings.live2d).toBe(false);
    expect(localStorage.getItem("live2d")).toBe("false");
    expect(live2dCrashMarkerSet()).toBe(false);
    expect(reasons).toEqual(["the graphics context was lost"]);
    const notice = state.icLog.at(-1) as { kind?: string; text?: string };
    expect(notice.kind).toBe("notice");
    expect(String(notice.text)).toContain("graphics context");
    expect(String(notice.text)).toContain("Live2D tab");
  });
});
