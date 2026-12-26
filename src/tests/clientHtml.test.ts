import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The classic client page is static HTML: its controls are wired by
// `data-action` attributes and ids, so the markup is what the UI exposes.
const html = readFileSync(new URL("../../public/client.html", import.meta.url), "utf8");

describe("client page", () => {
  test("has no voice chat controls", () => {
    expect(html).not.toContain("voice_speaker_overlay");
    expect(html).not.toContain("voice_settings");
    expect(html).not.toContain("toggleVoice");
    expect(html).not.toContain("Voice Chat");
  });
});
