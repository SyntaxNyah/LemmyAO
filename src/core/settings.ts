import { reactive, readonly } from "@vue/reactivity";

interface Codec<T> {
  decode(raw: string | null, fallback: T): T;
  encode(value: T): string;
}

const text: Codec<string> = {
  decode: (raw, fallback) => raw ?? fallback,
  encode: (v) => v,
};

const lines: Codec<string[]> = {
  decode: (raw, fallback) => (raw == null ? fallback : raw.split("\n")),
  encode: (v) => v.join("\n"),
};

const stringList: Codec<string[]> = {
  decode: (raw, fallback) => {
    try {
      const v = JSON.parse(raw ?? "");
      return Array.isArray(v) ? v.filter((x) => typeof x === "string") : fallback;
    } catch {
      return fallback;
    }
  },
  encode: (v) => JSON.stringify(v),
};

const range = (min: number, max: number): Codec<number> => ({
  decode: (raw, fallback) => {
    if (raw == null || raw.trim() === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  },
  encode: (v) => String(Math.min(max, Math.max(min, v))),
});

// Legacy keys used two boolean spellings; each key keeps the one it shipped with.
const flag = (on: string, off: string): Codec<boolean> => ({
  decode: (raw, fallback) => (raw === on ? true : raw === off ? false : fallback),
  encode: (v) => (v ? on : off),
});
const flagText = flag("true", "false");
const flag01 = flag("1", "0");

interface Field<T> {
  key: string;
  codec: Codec<T>;
  fallback: T;
}

const field = <T>(key: string, codec: Codec<T>, fallback: T): Field<T> => ({
  key,
  codec,
  fallback,
});

const schema = {
  /** Spectator guest name, picked once; a custom OOC name overrides it. */
  oocName: field("OOC_name", text, ""),
  /** A name used only for OOC chat; "" follows the character/showname. */
  customOocName: field("customOocName", text, ""),
  showname: field("ic_chat_name", text, ""),
  callwords: field("callwords", lines, [] as string[]),
  /** Ms between revealed letters; higher is slower. Blips follow the same rhythm. */
  textSpeed: field("textSpeed", range(5, 100), 60),
  /** Split overlong IC messages into queued parts instead of letting the server cut them. */
  splitMessages: field("splitLongMessages", flagText, true),
  /** Code points per queued part; the protocol limit is 250. */
  messageSplitLimit: field("messageSplitLimit", range(50, 250), 250),
  /** Seconds between queued parts. */
  messageSplitDelay: field("messageSplitDelay", range(1, 10), 6),
  font: field("selectedFont", text, "sans-serif"),
  customFont: field("customFont", text, ""),

  musicVolume: field("musicVolume", range(0, 1), 1),
  sfxVolume: field("sfxVolume", range(0, 1), 1),
  blipVolume: field("blipVolume", range(0, 1), 1),
  blipPitch: field("blipPitch", range(0.5, 2), 1),
  musicMuted: field("musicMuted", flag01, false),
  sfxMuted: field("sfxMuted", flag01, false),
  blipMuted: field("blipMuted", flag01, false),

  panTilt: field("panTilt", flagText, false),
  widescreen: field("widescreen", flagText, false),
  /** Position pad axes that don't move. */
  offsetLockX: field("offsetLockX", flagText, false),
  offsetLockY: field("offsetLockY", flagText, true),
  hideDesks: field("hideDesks", flagText, false),
  /** Draws defense/prosecution health bars on the stage; off by default. */
  showPenaltyBars: field("showPenaltyBars", flagText, false),
  /** Show the position thumbnails under the Background tab; toggled from that panel. */
  showBackgroundPositions: field("showBackgroundPositions", flagText, true),
  chatOffset: field("chatOffset", range(0, 100), 0),
  /** Never send preanimations for our own messages; off by default. */
  disablePreanim: field("preanimDisabled", flagText, false),
  /** Show the emote grid in pages instead of one long list; off by default. */
  emotePaging: field("emotePaging", flagText, false),
  /** Emote buttons per page while `emotePaging` is on. */
  emotePageSize: field("emotePageSize", range(1, 100), 20),
  preanimGlow: field("preanimGlowEnabled", flagText, true),
  preanimGlowColor: field("preanimGlowColor", text, "#ffcf4d"),
  preanimGlowIntensity: field("preanimGlowIntensity", range(0, 100), 50),
  /**
   * Render Live2D/spine characters in this browser. Off skips every skeleton
   * and WebGL context for low-end GPUs; personas still travel on the wire, so
   * other clients keep seeing them. Toggled from the Live2D tab.
   */
  live2d: field("live2d", flagText, true),

  /** Join voice chat (listening) on servers that offer it; off until the player opts in. */
  voiceEnabled: field("voiceEnabled", flagText, false),
  voiceInputDevice: field("voiceInputDevice", text, ""),
  voiceMuted: field("vcMuted", flag01, false),
  voiceOpenMic: field("voiceOpenMic", flag01, false),
  voiceOutputVolume: field("voiceOutputVolume", range(0, 1), 1),

  /** "modern" or "classic"; anything else is Modern. */
  theme: field("uiTheme", text, "modern"),
  /** A CSS colour replacing the theme's accent; "" keeps the default. */
  accent: field("uiAccent", text, ""),

  favouriteServers: field("favouriteServers", stringList, [] as string[]),
  /** Lowercased area names, shared across servers for now. */
  favouriteAreas: field("favouriteAreas", stringList, [] as string[]),
  /** Client tab ids in display order; tabs missing from it keep their default place at the end. */
  tabOrder: field("tabOrder", stringList, [] as string[]),
  /** The landscape panel arrangement (ui/client/panelLayout.ts) as JSON; "" for the default. */
  panelLayout: field("panelLayout", text, ""),
  /** Portrait's viewport height set in edit mode, as a fraction of the window; 0 keeps the default. */
  layoutViewportPortrait: field("layoutViewportPortrait", range(0, 1), 0),
};

type Schema = typeof schema;
export type SettingKey = keyof Schema;
export type Settings = { [K in SettingKey]: Schema[K] extends Field<infer T> ? T : never };

// Private browsing and blocked site data make localStorage throw.
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* settings still apply for this session */
  }
}

function load<K extends SettingKey>(name: K): Settings[K] {
  const { key, codec, fallback } = schema[name] as unknown as Field<Settings[K]>;
  return codec.decode(read(key), fallback);
}

function loadAll(): Settings {
  const out = {} as Settings;
  for (const name of Object.keys(schema) as SettingKey[]) {
    (out as Record<SettingKey, unknown>)[name] = load(name);
  }
  return out;
}

const state = reactive(loadAll()) as Settings;

/** Live, read-only view of every setting. Change values with `setSetting`. */
export const settings: Readonly<Settings> = readonly(state) as Readonly<Settings>;

export function setSetting<K extends SettingKey>(name: K, value: Settings[K]) {
  const { key, codec } = schema[name] as unknown as Field<Settings[K]>;
  const encoded = codec.encode(value);
  write(key, encoded);
  (state as Settings)[name] = codec.decode(encoded, value);
}

/** Clears the given settings (all by default) and restores their defaults. */
export function resetSettings(names: readonly SettingKey[] = Object.keys(schema) as SettingKey[]) {
  for (const name of names) {
    write(schema[name].key, null);
    (state as Record<SettingKey, unknown>)[name] = load(name);
  }
}

/** Re-reads storage, e.g. after another tab changed it. */
export function reloadSettings() {
  Object.assign(state, loadAll());
}

/** Old integer-id key; only read once, to carry a player's list over to names. */
const legacyFavouritesKey = (host: string) => `favourites_${host}`;
const favouriteCharactersKey = (host: string) => `favouriteCharacters_${host}`;

const favouriteName = (name: string) => name.trim().toLowerCase();

/**
 * Favourite character names (lowercased), in the order they were favourited,
 * stored per asset host. Names survive a reordered roster, unlike the old
 * integer ids.
 */
export function getFavouriteCharacters(host: string): Set<string> {
  try {
    const parsed = JSON.parse(read(favouriteCharactersKey(host)) ?? "[]");
    return new Set(
      Array.isArray(parsed)
        ? parsed
          .filter((name): name is string => typeof name === "string")
          .map(favouriteName)
          .filter(Boolean)
        : [],
    );
  } catch {
    return new Set();
  }
}

export function setFavouriteCharacters(host: string, names: Iterable<string>) {
  const unique = new Set([...names].map(favouriteName).filter(Boolean));
  write(favouriteCharactersKey(host), JSON.stringify([...unique]));
}

/**
 * Translates the old roster-index favourites to names once, then drops the old
 * key. `nameForId` resolves an id against the current roster; ids the roster no
 * longer has are dropped.
 */
export function migrateFavouriteCharacters(host: string, nameForId: (id: number) => string | undefined): Set<string> {
  if (read(favouriteCharactersKey(host)) !== null) {
    write(legacyFavouritesKey(host), null);
    return getFavouriteCharacters(host);
  }

  let ids: number[] = [];
  try {
    const parsed = JSON.parse(read(legacyFavouritesKey(host)) ?? "[]");
    ids = Array.isArray(parsed) ? parsed.filter(Number.isInteger) : [];
  } catch {
    // A corrupt legacy list has nothing to carry over.
  }
  if (ids.length) setFavouriteCharacters(host, ids.map(nameForId).filter((name): name is string => !!name));
  write(legacyFavouritesKey(host), null);
  return getFavouriteCharacters(host);
}

const backgroundFavouritesKey = (host: string) => `favouriteBackgrounds_${host}`;

/** Favourite background folder names (lowercased), stored per asset host. */
export function getFavouriteBackgrounds(host: string): Set<string> {
  try {
    const parsed = JSON.parse(read(backgroundFavouritesKey(host)) ?? "[]");
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((name): name is string => typeof name === "string").map((name) => name.toLowerCase())
        : [],
    );
  } catch {
    return new Set();
  }
}

export function setFavouriteBackgrounds(host: string, names: Iterable<string>) {
  write(backgroundFavouritesKey(host), JSON.stringify([...names].map((name) => name.toLowerCase())));
}