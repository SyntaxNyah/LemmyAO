import { describe, test, expect, beforeEach, spyOn } from "bun:test";
import { effect } from "@vue/reactivity";
import {
  settings,
  setSetting,
  resetSettings,
  reloadSettings,
  getFavouriteCharacters,
  setFavouriteCharacters,
  migrateFavouriteCharacters,
  getFavouriteBackgrounds,
  setFavouriteBackgrounds,
} from "../core/settings";

beforeEach(() => {
  localStorage.clear();
  reloadSettings();
});

describe("settings", () => {
  test("falls back to defaults when nothing is stored", () => {
    expect(settings.font).toBe("sans-serif");
    expect(settings.musicVolume).toBe(1);
    expect(settings.preanimGlow).toBe(true);
    expect(settings.panTilt).toBe(false);
    expect(settings.callwords).toEqual([]);
    expect(settings.showPenaltyBars).toBe(false);
    expect(settings.showBackgroundPositions).toBe(true);
    expect(settings.disablePreanim).toBe(false);
    expect(settings.emotePaging).toBe(false);
    expect(settings.emotePageSize).toBe(20);
    expect(settings.textSpeed).toBe(60);
  });

  test("the preanim opt-out reads the classic UI's key", () => {
    localStorage.setItem("preanimDisabled", "true");
    reloadSettings();
    expect(settings.disablePreanim).toBe(true);
  });

  test("penalty bars are opt-in", () => {
    setSetting("showPenaltyBars", true);
    expect(settings.showPenaltyBars).toBe(true);
    expect(localStorage.getItem("showPenaltyBars")).toBe("true");
  });

  test("a stored Live2D setting is ignored", () => {
    localStorage.setItem("live2d", "false");
    reloadSettings();
    expect(Object.keys(settings)).not.toContain("live2d");
  });

  test("text speed is adjustable and clamped", () => {
    setSetting("textSpeed", 5);
    expect(settings.textSpeed).toBe(5);
    expect(localStorage.getItem("textSpeed")).toBe("5");

    setSetting("textSpeed", 100);
    expect(settings.textSpeed).toBe(100);
    setSetting("textSpeed", 1);
    expect(settings.textSpeed).toBe(5);
    setSetting("textSpeed", 500);
    expect(settings.textSpeed).toBe(100);
  });

  test("emote paging is opt-in and remembers a clamped page size", () => {
    setSetting("emotePaging", true);
    setSetting("emotePageSize", 10);
    expect(settings.emotePaging).toBe(true);
    expect(settings.emotePageSize).toBe(10);
    expect(localStorage.getItem("emotePaging")).toBe("true");
    expect(localStorage.getItem("emotePageSize")).toBe("10");

    setSetting("emotePageSize", 0);
    expect(settings.emotePageSize).toBe(1);
    setSetting("emotePageSize", 500);
    expect(settings.emotePageSize).toBe(100);
  });

  test("reads values written by the legacy UI", () => {
    localStorage.setItem("OOC_name", "Phoenix");
    localStorage.setItem("musicVolume", "0.25");
    localStorage.setItem("musicMuted", "1");
    localStorage.setItem("panTilt", "true");
    localStorage.setItem("preanimGlowEnabled", "false");
    localStorage.setItem("callwords", "objection\nhold it");
    reloadSettings();

    expect(settings.oocName).toBe("Phoenix");
    expect(settings.musicVolume).toBe(0.25);
    expect(settings.musicMuted).toBe(true);
    expect(settings.panTilt).toBe(true);
    expect(settings.preanimGlow).toBe(false);
    expect(settings.callwords).toEqual(["objection", "hold it"]);
  });

  test("writes in the legacy formats", () => {
    setSetting("sfxMuted", true);
    setSetting("hideDesks", true);
    setSetting("blipVolume", 0.5);
    setSetting("callwords", ["a", "b"]);

    expect(localStorage.getItem("sfxMuted")).toBe("1");
    expect(localStorage.getItem("hideDesks")).toBe("true");
    expect(localStorage.getItem("blipVolume")).toBe("0.5");
    expect(localStorage.getItem("callwords")).toBe("a\nb");
  });

  test("clamps ranges and ignores garbage", () => {
    localStorage.setItem("chatOffset", "250");
    localStorage.setItem("sfxVolume", "loud");
    localStorage.setItem("blipPitch", "");
    reloadSettings();
    expect(settings.chatOffset).toBe(100);
    expect(settings.sfxVolume).toBe(1);
    expect(settings.blipPitch).toBe(1);

    setSetting("preanimGlowIntensity", -5);
    expect(settings.preanimGlowIntensity).toBe(0);
    expect(localStorage.getItem("preanimGlowIntensity")).toBe("0");
  });

  test("unknown boolean spellings fall back to the default", () => {
    localStorage.setItem("preanimGlowEnabled", "yes");
    localStorage.setItem("musicMuted", "true");
    reloadSettings();
    expect(settings.preanimGlow).toBe(true);
    expect(settings.musicMuted).toBe(false);
  });

  test("is reactive", () => {
    const seen: number[] = [];
    effect(() => seen.push(settings.musicVolume));
    setSetting("musicVolume", 0.3);
    expect(seen).toEqual([1, 0.3]);
  });

  test("the exported view is read-only", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    (settings as { font: string }).font = "serif";
    expect(settings.font).toBe("sans-serif");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test("reset clears only the named settings", () => {
    setSetting("font", "serif");
    setSetting("oocName", "Edgeworth");
    resetSettings(["font"]);

    expect(settings.font).toBe("sans-serif");
    expect(localStorage.getItem("selectedFont")).toBeNull();
    expect(settings.oocName).toBe("Edgeworth");
  });

  test("reset with no arguments clears everything", () => {
    setSetting("font", "serif");
    setSetting("panTilt", true);
    resetSettings();
    expect(settings.font).toBe("sans-serif");
    expect(settings.panTilt).toBe(false);
  });

  test("stored voice chat settings are ignored", () => {
    localStorage.setItem("voiceEnabled", "true");
    localStorage.setItem("voiceInputDevice", "mic-1");
    localStorage.setItem("vcMuted", "1");
    localStorage.setItem("voiceOpenMic", "1");
    localStorage.setItem("voiceOutputVolume", "0.5");
    reloadSettings();

    const keys = Object.keys(settings);
    for (const name of ["voiceEnabled", "voiceInputDevice", "voiceMuted", "voiceOpenMic", "voiceOutputVolume"]) {
      expect(keys).not.toContain(name);
    }
  });
});

describe("character favourites", () => {
  test("are stored per asset host, by name and in the order starred", () => {
    setFavouriteCharacters("https://a.example/", ["Phoenix", "edgeworth", "Phoenix", " "]);
    expect([...getFavouriteCharacters("https://a.example/")]).toEqual(["phoenix", "edgeworth"]);
    expect(getFavouriteCharacters("https://b.example/").size).toBe(0);
    expect(localStorage.getItem("favouriteCharacters_https://a.example/")).toBe('["phoenix","edgeworth"]');
  });

  test("survive corrupt storage", () => {
    localStorage.setItem("favouriteCharacters_h", "{not json");
    expect(getFavouriteCharacters("h").size).toBe(0);
    localStorage.setItem("favouriteCharacters_h", '["GS4", 7, "Anime", " gs4 "]');
    expect([...getFavouriteCharacters("h")]).toEqual(["gs4", "anime"]);
  });

  test("move legacy roster ids to names once", () => {
    localStorage.setItem("favourites_h", "[4,1,9]");
    const roster = ["Fenomeno3D", "test3d", "1127-cti", "Phoenix", "Edgeworth"];

    expect([...migrateFavouriteCharacters("h", (id) => roster[id])]).toEqual(["edgeworth", "test3d"]);
    expect(localStorage.getItem("favouriteCharacters_h")).toBe('["edgeworth","test3d"]');
    expect(localStorage.getItem("favourites_h")).toBeNull();
    // The translated list wins from now on.
    expect([...migrateFavouriteCharacters("h", () => "Phoenix")]).toEqual(["edgeworth", "test3d"]);
  });

  test("a legacy list does not overwrite names already stored", () => {
    localStorage.setItem("favouriteCharacters_h", '["edgeworth"]');
    localStorage.setItem("favourites_h", "[1]");
    expect([...migrateFavouriteCharacters("h", () => "Phoenix")]).toEqual(["edgeworth"]);
    expect(localStorage.getItem("favourites_h")).toBeNull();
  });

  test("a corrupt legacy list is dropped", () => {
    localStorage.setItem("favourites_h", "{not json");
    expect(migrateFavouriteCharacters("h", () => "Phoenix").size).toBe(0);
    expect(localStorage.getItem("favourites_h")).toBeNull();
  });
});

describe("background favourites", () => {
  test("are stored per asset host, lowercased", () => {
    setFavouriteBackgrounds("https://a.example/", ["GS4", "Anime"]);
    expect([...getFavouriteBackgrounds("https://a.example/")]).toEqual(["gs4", "anime"]);
    expect(getFavouriteBackgrounds("https://b.example/").size).toBe(0);
    expect(localStorage.getItem("favouriteBackgrounds_https://a.example/")).toBe('["gs4","anime"]');
  });

  test("survive corrupt storage", () => {
    localStorage.setItem("favouriteBackgrounds_h", "{not json");
    expect(getFavouriteBackgrounds("h").size).toBe(0);
    localStorage.setItem("favouriteBackgrounds_h", '["GS4", 7, "anime"]');
    expect([...getFavouriteBackgrounds("h")]).toEqual(["gs4", "anime"]);
  });
});