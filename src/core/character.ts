import { parseCharIni, Side, type CharIni } from "aolib-ts";
import { ownFolderName, state, type Emote } from "./state";
import { draft } from "./commands";
import { settings } from "./settings";

// parseCharIni needs an [options] name and at least one emote.
const STUB_INI = "[options]\nname = -\n[emote normal]\nanim = normal.png\n";

export interface LoadedIni {
  ini: CharIni;
  /** The file exists and parsed. */
  found: boolean;
  /** The request itself failed (network, timeout, server error); not cached, so it can be retried. */
  failed: boolean;
}

const iniCache = new Map<string, Promise<LoadedIni>>();
const INI_TIMEOUT_MS = 15000;

export const characterFolder = (name: string) =>
  `${state.server.assetHost}characters/${encodeURI(name.toLowerCase())}/`;

/**
 * Fetches and parses a character's char.ini once per asset host. A missing or
 * unreadable file yields a one-emote stub so callers can carry on. `priority`
 * lets our own character jump ahead of icons and other players' files.
 */
export function loadCharIni(name: string, priority: RequestPriority = "auto"): Promise<LoadedIni> {
  const url = `${characterFolder(name)}char.ini`;
  let pending = iniCache.get(url);
  if (!pending) {
    pending = fetch(url, { priority, signal: AbortSignal.timeout(INI_TIMEOUT_MS) })
      .then(async (res) => {
        if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) return { ini: parseCharIni(STUB_INI), found: false, failed: false };
        try {
          return { ini: parseCharIni(await res.text()), found: true, failed: false };
        } catch (err) {
          console.warn(`character ${name} has an unreadable char.ini:`, err);
          return { ini: parseCharIni(STUB_INI), found: false, failed: false };
        }
      })
      .catch((err) => {
        console.warn(`could not load ${name}'s char.ini:`, err);
        iniCache.delete(url);
        return { ini: parseCharIni(STUB_INI), found: false, failed: true };
      });
    iniCache.set(url, pending);
  }
  return pending;
}

const KNOWN_SIDES = new Set<string>(Object.values(Side));

/**
 * How a character's `[Options] model` key renders: a .pmx is a Babylon/MMD
 * model, a .json is a spine skeleton (its atlas shares the stem), and a
 * `shinycolors:` spec streams a ShinyColors costume from the dress-list API.
 * Anything else (and no key) keeps the 2D sprites.
 */
export function modelFormat(model: string): "mmd" | "spine" | "spine-api" | null {
  const file = String(model ?? "").trim().toLowerCase();
  if (!file) return null;
  if (file.startsWith("shinycolors:")) return "spine-api";
  if (file.endsWith(".pmx")) return "mmd";
  if (file.endsWith(".json")) return "spine";
  return null;
}


/** What the viewport needs to show a character, from its char.ini. */
export interface CharacterInfo {
  name: string;
  showname: string;
  side: Side;
  blips: string;
  chatbox: string;
  /** A .pmx model marks a 3D (MMD) character; "" for sprites. */
  model: string;
  ini: CharIni;
  /** The char.ini exists and parsed. */
  found: boolean;
  /** The char.ini request failed; the fields are fallbacks. */
  failed: boolean;
}

/**
 * A character's display data, by folder name (what MS carries, so iniswaps
 * resolve to the swapped character). Shares loadCharIni's cache.
 */
export async function characterInfo(name: string, priority: RequestPriority = "auto"): Promise<CharacterInfo> {
  const { ini, found, failed } = await loadCharIni(name, priority);
  const opt = ini.options;
  const side = String(opt.side ?? "").toLowerCase();
  return {
    name,
    showname: String(opt.showname || name),
    side: KNOWN_SIDES.has(side) ? (side as Side) : Side.wit,
    blips: String(opt.blips || "male").toLowerCase(),
    // An absent chat key would read as a blankpost and hide the chatbox.
    chatbox: String(opt.chat || opt.category || "").toLowerCase() || "default",
    model: String(opt.model ?? "").toLowerCase(),
    ini,
    found,
    failed,
  };
}

/** Turns a parsed char.ini into what the IC controls and MS need. */
export function emotesFromIni(ini: CharIni): Emote[] {
  return ini.emotes.map((e, i) => ({
    index: i + 1,
    label: e.name ?? "",
    preanim: (e.preanim ?? "-").toLowerCase(),
    anim: (e.anim ?? "").toLowerCase(),
    modifier: e.modifier,
    deskModifier: e.deskmod,
    sfx: (e.sound ?? "0").toLowerCase(),
    sfxDelay: e.sounddelayms ?? 0,
  }));
}

/** Points the draft at an emote, defaulting SFX and preanim to what it ships with. */
export function selectEmote(index: number) {
  const emote = state.self.character?.emotes[index];
  if (!emote) return;
  state.self.emoteIndex = index;
  useEmote(emote);
}

function useEmote(emote: Emote) {
  draft.emote = {
    preanim: emote.preanim,
    anim: emote.anim,
    modifier: emote.modifier,
    deskModifier: emote.deskModifier,
    sfx: emote.sfx,
    sfxDelay: emote.sfxDelay,
  };
  draft.sendSfx = emote.sfx.length > 1;
  // The persistent opt-out wins over the per-emote default.
  draft.sendPreanim = !settings.disablePreanim && emote.preanim !== "-" && emote.preanim !== "";
}

/** Chooses where to speak from; "" means the character's own side. */
export function setPosition(position: Side | "") {
  state.self.position = position;
  draft.side = position || state.self.character?.side || Side.wit;
}

const RETRY_DELAYS_MS = [1000, 3000];

type FolderLoad = { kind: "loaded"; info: CharacterInfo } | { kind: "superseded" } | { kind: "idle" };

let ownLoadSeq = 0;

/**
 * Loads `folder` as the character we play, retrying a failed request before
 * reporting it. A newer load supersedes one still in flight, so a late answer
 * never overwrites newer state.
 */
async function loadOwnCharacterFolder(folder: string): Promise<FolderLoad> {
  const seq = ++ownLoadSeq;
  state.self.character = null;
  state.self.characterLoad = folder ? "loading" : "idle";
  if (!folder) return { kind: "idle" };

  let info = await characterInfo(folder, "high");
  for (const delay of RETRY_DELAYS_MS) {
    if (!info.failed || seq !== ownLoadSeq) break;
    await new Promise((r) => setTimeout(r, delay));
    info = await characterInfo(folder, "high");
  }
  if (seq !== ownLoadSeq) return { kind: "superseded" };

  if (info.failed) {
    state.self.characterLoad = "failed";
    // Without the character's files (e.g. an asset host that blocks this site), still allow talking with the stub's emote.
    setPosition(state.self.position);
    useEmote(emotesFromIni(info.ini)[0]);
    return { kind: "loaded", info };
  }
  state.self.characterLoad = "idle";
  state.self.character = {
    name: folder,
    showname: info.showname,
    side: info.side,
    emotes: emotesFromIni(info.ini),
    model: info.model,
    live2d: modelFormat(info.model) === "spine-api",
  };
  setPosition(state.self.position);
  selectEmote(0);
  return { kind: "loaded", info };
}

/**
 * Loads our character after the server assigns it (PV), ahead of everything
 * else. A roster pick ends any iniswap.
 */
export async function loadOwnCharacter(charId: number) {
  state.self.iniswap = "";
  await loadOwnCharacterFolder(state.characters[charId]?.name ?? "");
}

/** Retries loading the folder we play as (the roster character, or our active iniswap). */
export async function reloadOwnCharacter() {
  await loadOwnCharacterFolder(ownFolderName());
}

/** What came of asking to iniswap into a folder. */
export type IniswapOutcome = "applied" | "missing" | "failed" | "spectating" | "empty" | "superseded";

/**
 * Swaps the folder we play as without touching our roster slot: outgoing MS
 * carries `name` while char_id stays ours. Refused while spectating.
 */
export async function applyIniswap(name: string): Promise<IniswapOutcome> {
  const folder = name.trim();
  if (state.self.charId < 0) return "spectating";
  if (!folder) return "empty";
  state.self.iniswap = folder;
  const load = await loadOwnCharacterFolder(folder);
  if (load.kind === "superseded") return "superseded";
  if (load.kind === "idle") return "empty";
  if (load.info.failed) return "failed";
  return load.info.found ? "applied" : "missing";
}

/** Ends the iniswap and loads the roster character in our slot again. */
export async function clearIniswap() {
  if (!state.self.iniswap) return;
  state.self.iniswap = "";
  await loadOwnCharacterFolder(state.characters[state.self.charId]?.name ?? "");
}
