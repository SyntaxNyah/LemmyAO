import { reactive, ref } from "vue";

/** Every panel can remember its own text/UI size; the IC bar is a zone of its own. */
export const UI_SCALE_ZONES = [
  "ic",
  "emotes",
  "log",
  "live2d",
  "ooc",
  "areas",
  "music",
  "players",
  "background",
  "evidence",
  "iniswap",
  "settings",
] as const;
export type UiScaleZone = (typeof UI_SCALE_ZONES)[number];

export const UI_SCALE_LABELS: Record<UiScaleZone, string> = {
  ic: "IC chat text",
  emotes: "IC options",
  log: "Chatlog",
  live2d: "Live2D",
  ooc: "OOC chat",
  areas: "Areas",
  music: "Music",
  players: "Players",
  background: "Background",
  evidence: "Evidence",
  iniswap: "Iniswap",
  settings: "Settings",
};

export const UI_SCALE_MIN = 0.75;
export const UI_SCALE_MAX = 2;
export const UI_SCALE_STEP = 0.1;
const DEFAULT_SCALE = 1;
const STORAGE_KEY = "uiScales";

type ScaleMap = Partial<Record<UiScaleZone, number>>;

const isZone = (value: string): value is UiScaleZone => (UI_SCALE_ZONES as readonly string[]).includes(value);

export function clampUiScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SCALE;
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(value * 100) / 100));
}

function load(): ScaleMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: ScaleMap = {};
    for (const [zone, value] of Object.entries(parsed)) {
      if (isZone(zone) && typeof value === "number") out[zone] = clampUiScale(value);
    }
    return out;
  } catch {
    return {};
  }
}

const scales = reactive<ScaleMap>(load());

export function uiScaleFor(zone: UiScaleZone): number {
  return scales[zone] ?? DEFAULT_SCALE;
}

/** A CSS variable consumed by App.vue: panels zoom their content, the IC bar its text. */
export function uiScaleStyle(zone: UiScaleZone): Record<string, string> {
  return { "--ui-scale": String(uiScaleFor(zone)) };
}

function persist() {
  try {
    const saved = Object.fromEntries(Object.entries(scales).filter(([, value]) => value != null));
    if (Object.keys(saved).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* scaling still applies for this session */
  }
}

/** Shown briefly after a Ctrl+wheel step, so the new size has a visible number. */
export const uiScaleNotice = ref<{ zone: UiScaleZone; percent: number } | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function announce(zone: UiScaleZone) {
  uiScaleNotice.value = { zone, percent: Math.round(uiScaleFor(zone) * 100) };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (uiScaleNotice.value = null), 900);
}

/** One Ctrl+wheel notch: up/left grows, down/right shrinks. Returns the new scale. */
export function stepUiScale(zone: UiScaleZone, direction: 1 | -1): number {
  const next = clampUiScale(uiScaleFor(zone) + direction * UI_SCALE_STEP);
  if (next === DEFAULT_SCALE) delete scales[zone];
  else scales[zone] = next;
  persist();
  announce(zone);
  return next;
}

/** The zone under an event target, so nested controls resize their whole panel. */
export function zoneAt(target: EventTarget | null): UiScaleZone | undefined {
  const el =
    target instanceof Element ? target.closest<HTMLElement>("[data-ui-scale], [data-ui-wheel-zone]") : null;
  const zone = el?.dataset.uiScale ?? el?.dataset.uiWheelZone;
  return zone && isZone(zone) ? zone : undefined;
}

export function resetUiScales() {
  for (const zone of UI_SCALE_ZONES) delete scales[zone];
  persist();
  uiScaleNotice.value = null;
}
