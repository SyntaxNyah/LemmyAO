/**
 * Per-server character wardrobe: favourite characters filed into colored
 * folders. It lives beside the favourite list in localStorage so two servers
 * with the same character names keep separate wardrobes.
 */

export const WARDROBE_VERSION = 1;

export const FOLDER_COLORS = ["#6d8cff", "#ff8f5e", "#64d39a", "#f0c75e", "#d58cff", "#ff6b8a"];

export interface WardrobeFolder {
  id: string;
  name: string;
  color: string;
  /** Lowercased character names, in the order they were filed. */
  characters: string[];
}

export interface WardrobeData {
  version: typeof WARDROBE_VERSION;
  /** Alphabetical folder names, or the user's own order. */
  sort: "alpha" | "custom";
  folders: WardrobeFolder[];
}

export interface WardrobeImport {
  /** Every character named by the file (favourites plus folder members). */
  favourites: string[];
  wardrobe: WardrobeData;
}

const KEY = (host: string) => `characterWardrobe_${host}`;
const nameKey = (name: string) => name.trim().toLowerCase();
const DEFAULT_COLOR = FOLDER_COLORS[0];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const emptyWardrobe = (sort: WardrobeData["sort"] = "alpha"): WardrobeData => ({
  version: WARDROBE_VERSION,
  sort,
  folders: [],
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const read = (host: string): string | null => {
  try {
    return localStorage.getItem(KEY(host));
  } catch {
    return null;
  }
};

const write = (host: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(KEY(host));
    else localStorage.setItem(KEY(host), value);
  } catch {
    /* wardrobe still works for this session */
  }
};

/** A stable-ish id for a new folder; imported ids are kept when usable. */
export const newFolderId = () =>
  `folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const cleanName = (value: unknown, fallback: string): string => {
  const text = typeof value === "string" ? value.trim() : "";
  return text || fallback;
};

const cleanColor = (value: unknown): string =>
  typeof value === "string" && HEX_COLOR.test(value) ? value.toLowerCase() : DEFAULT_COLOR;

const cleanCharacters = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const name = nameKey(item);
    if (name) seen.add(name);
  }
  return [...seen];
};

/**
 * Validates untrusted wardrobe data. Missing ids are generated, names are
 * trimmed, colors fall back to the first palette colour and characters are
 * lowercased and deduped. Returns null for a non-object.
 */
export function normalizeWardrobe(value: unknown): WardrobeData | null {
  if (!isRecord(value)) return null;
  const rawFolders = Array.isArray(value.folders) ? value.folders : [];
  const usedIds = new Set<string>();
  const folders: WardrobeFolder[] = [];
  rawFolders.forEach((raw, index) => {
    if (!isRecord(raw)) return;
    let id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || usedIds.has(id)) id = `folder-${index + 1}`;
    while (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);
    folders.push({
      id,
      name: cleanName(raw.name, `Folder ${index + 1}`).slice(0, 60),
      color: cleanColor(raw.color),
      characters: cleanCharacters(raw.characters),
    });
  });
  return {
    version: WARDROBE_VERSION,
    sort: value.sort === "custom" ? "custom" : "alpha",
    folders,
  };
}

/** Reads this server's wardrobe, falling back to an empty one. */
export function getWardrobe(host: string): WardrobeData {
  const raw = read(host);
  if (!raw) return emptyWardrobe();
  try {
    return normalizeWardrobe(JSON.parse(raw)) ?? emptyWardrobe();
  } catch {
    return emptyWardrobe();
  }
}

/** Saves this server's wardrobe, normalizing it first. */
export function setWardrobe(host: string, value: WardrobeData | null) {
  if (value === null) {
    write(host, null);
    return;
  }
  write(host, JSON.stringify(normalizeWardrobe(value) ?? emptyWardrobe()));
}

/** The folder containing a name, if any. */
export function folderFor(data: WardrobeData, name: string): WardrobeFolder | undefined {
  const key = nameKey(name);
  return data.folders.find((folder) => folder.characters.includes(key));
}

/** Every character filed in any folder. */
export function wardrobeCharacters(data: WardrobeData): string[] {
  return [...new Set(data.folders.flatMap((folder) => folder.characters))];
}

const namesFrom = (value: unknown): string[] => cleanCharacters(value);

/**
 * Reads a wardrobe file, a layout file that carries a wardrobe, or a plain
 * JSON array of favourite names. Throws a user-readable error when it has no
 * wardrobe or favourites at all.
 */
export function parseWardrobeText(text: string): WardrobeImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (Array.isArray(parsed)) {
    return { favourites: namesFrom(parsed), wardrobe: emptyWardrobe() };
  }
  if (!isRecord(parsed)) throw new Error("That file doesn't contain a wardrobe.");

  const rawWardrobe = isRecord(parsed.wardrobe)
    ? parsed.wardrobe
    : Array.isArray(parsed.folders)
      ? parsed
      : undefined;
  const wardrobe = rawWardrobe ? normalizeWardrobe(rawWardrobe) : null;
  const explicit = namesFrom(parsed.favouriteCharacters ?? parsed.favorites ?? parsed.favourites);
  if (!wardrobe && !explicit.length) throw new Error("That file doesn't contain a wardrobe or favourites.");

  const data = wardrobe ?? emptyWardrobe();
  const favourites = [...new Set([...explicit, ...wardrobeCharacters(data)])];
  return { favourites, wardrobe: data };
}

/** A shareable wardrobe file; folder colours and sort order travel with it. */
export function wardrobeFileText(data: WardrobeData): string {
  const clean = normalizeWardrobe(data) ?? emptyWardrobe();
  return `${JSON.stringify(
    {
      format: "lemmyao-wardrobe",
      version: WARDROBE_VERSION,
      favouriteCharacters: wardrobeCharacters(clean),
      sort: clean.sort,
      folders: clean.folders,
    },
    null,
    2,
  )}
`;
}
