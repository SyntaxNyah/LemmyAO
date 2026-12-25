import { describe, expect, test } from "bun:test";
import { UI_SCALE_LABELS, UI_SCALE_ZONES } from "../ui/client/uiScale";
import { DEFAULT_TABS } from "../ui/client/tabs";

const panelTabs = DEFAULT_TABS.map((tab) => tab.id).filter((id) => id !== "viewport");

describe("ui scale zones", () => {
  test("every panel tab has a zone, and the removed Live2D zone is gone", () => {
    expect(UI_SCALE_ZONES).not.toContain("live2d");
    expect(Object.keys(UI_SCALE_LABELS)).not.toContain("live2d");
    expect([...UI_SCALE_ZONES]).toEqual(["ic", ...panelTabs]);
  });
});
