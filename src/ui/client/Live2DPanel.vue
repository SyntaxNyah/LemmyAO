<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { state } from "../../core/state";
import {
  dressLabel,
  fetchDresslist,
  fetchIdollist,
  findIdolByName,
  idolIdFromEnzaId,
  idolLabel,
  parseShinyModel,
  spineDataUrls,
  type DressAsset,
  type DressEntry,
  type IdolEntry,
} from "../../spine/shinycolors";
import { resolveIdle, type SpineAnimation } from "../../spine/animations";
import {
  fetchNikkeManifest,
  NIKKE_POSES,
  nikkeCostumePath,
  nikkeUrls,
  parseNikkePath,
  type NikkeCostume,
  type NikkePose,
} from "../../spine/nikke";
import {
  ARK_CATEGORIES,
  ARK_SUBCATEGORIES,
  arkCategoryOf,
  arkFolderFromPath,
  arkItems,
  arkLabel,
  arkSubForEntry,
  arknightsPath,
  fetchArkManifest,
  resolveArkCostume,
  type ArkCategoryId,
  type ArkManifest,
  type ArkSubId,
} from "../../spine/arknights";
import {
  CS_GROUPS,
  counterPath,
  counterTargetFromPath,
  csCategories,
  csGroupOf,
  csItems,
  csModelFor,
  fetchCsManifest,
  resolveCounterCostume,
  type CsGroupId,
  type CsManifest,
} from "../../spine/counterside";
import {
  TRICKCAL_DEFAULT_BODY,
  fetchTrickcalCharacters,
  findTrickcalByName,
  isTrickcalPath,
  parseTrickcalPath,
  probeTrickcalSkins,
  resolveTrickcalCostume,
  trickcalFolder,
  trickcalItems,
  trickcalNeedsFixMessage,
  trickcalPath,
  type TrickcalCharacter,
  type TrickcalSkin,
} from "../../spine/trickcal";
import ComboBox, { type ComboItem } from "../components/ComboBox.vue";
import { settings, setSetting } from "../../core/settings";
import { draft } from "../../core/commands";
import {
  clampZoom,
  enzaIdFromPath,
  loadPersona,
  onePerCategory,
  overlayCategory,
  savePersona,
  OVERLAY_CATEGORIES,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  type OverlayCategory,
  type SpinePersona,
} from "../../spine/persona";
import { chatboxFloorRatio } from "../../spine/zoom";
import { holdOffsetPreview, pulseOffsetPreview } from "./offsetPreview";
import { live2dPreviewZoom } from "./live2dPreview";
import type { SpinePreview } from "../../spine/preview";

// The Live2D tab: pick a ShinyColors costume and one body animation (+ any
// face_/lip_/eye_ overlays) for the character you're playing. The choice
// travels in every message's emote field, so Live2D-capable clients stream
// the same costume; clients without support show the missing sprite.
// The Live2D tab: pick a ShinyColors costume and one body animation (+ any
// face_/lip_/eye_ overlays) for the character you're playing. The choice
// travels in every message's emote field, so Live2D-capable clients stream
// the same costume; clients without support show the missing sprite.
const character = computed(() => state.self.character);
const persona = ref<SpinePersona | null>(null);
const idols = ref<IdolEntry[]>([]);
const idolId = ref("");
const busy = ref(false);
const status = ref("");
const error = ref(false);
const costumes = ref<DressEntry[]>([]);
const animations = ref<SpineAnimation[]>([]);
const canvas = ref<HTMLCanvasElement>();
const panelEl = ref<HTMLElement>();
let preview: SpinePreview | null = null;
let previewObserver: ResizeObserver | undefined;
/** Guards against an old costume finishing after a newer choice. */
let generation = 0;

// The preview is the IC stage at a smaller size: dragging updates the draft
// Position offset, wheel/pinch update the sent zoom, and the offset ghost
// appears in the viewport while adjusting.
const clampOffset = (value: number) => Math.min(100, Math.max(-100, Math.round(value)));
const pointers = new Map<number, { x: number; y: number }>();
let panPointer: number | null = null;
let pinch: { distance: number; zoom: number } | null = null;
/** Fractional drag position: tiny pointer moves accumulate instead of rounding away. */
let dragOffset: { x: number; y: number } | null = null;
/** Pins the preview transform: drag, wheel, pinch, sliders and reset do nothing. */
const locked = ref(false);

/** The same chatbox-floor pivot the courtroom uses, scaled to this canvas. */
function previewPivot(): number | undefined {
  const stage = document.querySelector<HTMLElement>(".viewport-frame");
  const chatbox = document.getElementById("client_chatcontainer");
  const ratio = stage ? chatboxFloorRatio(stage, chatbox) : undefined;
  const element = canvas.value;
  return ratio === undefined || !element ? undefined : ratio * element.clientHeight;
}

function pointerDistance(): number {
  const points = [...pointers.values()];
  if (points.length < 2) return 0;
  return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
}

function startPointer(event: PointerEvent) {
  if (locked.value || event.button !== 0 || !canvas.value || !persona.value) return;
  canvas.value.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 1) {
    panPointer = event.pointerId;
    dragOffset = { ...draft.pair.offset };
    holdOffsetPreview();
  } else {
    panPointer = null;
    pinch = { distance: pointerDistance(), zoom: zoom.value };
  }
}

function movePointer(event: PointerEvent) {
  if (locked.value || !pointers.has(event.pointerId)) return;
  const previous = pointers.get(event.pointerId)!;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size >= 2) {
    if (!pinch) pinch = { distance: pointerDistance(), zoom: zoom.value };
    const distance = pointerDistance();
    if (pinch && distance > 0 && pinch.distance > 0) {
      applyZoom(pinch.zoom * (distance / pinch.distance));
      pulseOffsetPreview();
    }
    return;
  }

  if (panPointer !== event.pointerId) return;
  const rect = canvas.value?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return;
  const dx = ((event.clientX - previous.x) / rect.width) * 100;
  const dy = ((event.clientY - previous.y) / rect.height) * 100;
  const base = dragOffset ?? draft.pair.offset;
  const next = { x: Math.min(100, Math.max(-100, base.x + dx)), y: Math.min(100, Math.max(-100, base.y + dy)) };
  dragOffset = next;
  setPreviewOffset(next.x, next.y);
}

function endPointer(event: PointerEvent) {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinch = null;
  if (pointers.size === 1) panPointer = [...pointers.keys()][0] ?? null;
  if (!pointers.size) {
    panPointer = null;
    dragOffset = null;
  }
}

function setPreviewOffset(x: number, y: number) {
  if (locked.value) return;
  const nextX = clampOffset(x);
  const nextY = clampOffset(y);
  if (nextX === draft.pair.offset.x && nextY === draft.pair.offset.y) return;
  draft.pair.offset.x = nextX;
  draft.pair.offset.y = nextY;
  preview?.setOffset({ x: nextX, y: nextY });
  pulseOffsetPreview();
}

function zoomPreview(event: WheelEvent) {
  // Ctrl+wheel is the shell's per-panel text size, not the character zoom.
  if (event.ctrlKey || event.metaKey || locked.value || !persona.value) return;
  applyZoom(zoom.value * Math.exp(-event.deltaY * 0.0015));
  pulseOffsetPreview();
}

function resetView() {
  if (locked.value || !persona.value) return;
  draft.pair.offset.x = 0;
  draft.pair.offset.y = 0;
  applyZoom(ZOOM_DEFAULT);
  preview?.setOffset({ x: 0, y: 0 });
  pulseOffsetPreview();
}

const bodyAnimations = computed(() => animations.value.filter((a) => !overlayCategory(a.name)));
const overlayGroups = computed(() =>
  OVERLAY_CATEGORIES.map((category) => ({
    category,
    label: category.charAt(0).toUpperCase() + category.slice(1),
    animations: animations.value.filter((a) => overlayCategory(a.name) === category),
    current: persona.value?.overlays.find((name) => overlayCategory(name) === category) ?? "",
  })).filter((group) => group.animations.length > 0),
);
const currentBody = computed(() => persona.value?.body ?? "");
/** The persona's zoom percent (100 when nothing was picked yet). */
const zoom = computed(() => persona.value?.zoom ?? ZOOM_DEFAULT);

/** Which host the costume comes from. */
type PersonaSource = "shiny" | "nikke" | "ark" | "counter" | "trickcal";
const source = ref<PersonaSource>("shiny");
const nikke = ref<NikkeCostume[]>([]);
const nikkeQuery = ref("");
const nikkeLoading = ref(false);
const isNikke = computed(() => persona.value?.path.startsWith("nikke/") ?? false);
const nikkePose = computed<NikkePose>(() => {
  const personaPath = persona.value?.path;
  return (personaPath ? parseNikkePath(personaPath)?.pose : undefined) ?? "full";
});
const nikkeItems = computed<ComboItem[]>(() => {
  const query = nikkeQuery.value.trim().toLowerCase();
  return nikke.value
    .filter((costume) => !query || costume.name.toLowerCase().includes(query) || costume.id.toLowerCase().includes(query))
    .slice(0, 50)
    .map((costume) => ({ key: costume.id, label: costume.name, hint: costume.id }));
});

// Arknights: one manifest with operators (defaults/skins), enemies
// (normal/elite/boss) and the animated E2 illustrations.
const arkManifest = ref<ArkManifest | null>(null);
const arkLoading = ref(false);
const arkQuery = ref("");
const arkCategory = ref<ArkCategoryId>("operator");
const arkSub = ref<ArkSubId>("all");
const isArk = computed(() => persona.value?.path.startsWith("arknights/") ?? false);
const arkSubcategories = computed(() => ARK_SUBCATEGORIES[arkCategory.value]);
const arkResults = computed(() =>
  arkManifest.value ? arkItems(arkManifest.value, arkCategory.value, arkSub.value, arkQuery.value, 50) : [],
);
const arkChoices = computed<ComboItem[]>(() =>
  arkResults.value.map((item) => ({ key: item.folder, label: item.label, hint: item.hint })),
);
const arkCount = computed(() => {
  if (arkLoading.value) return "Loading Arknights models\u2026";
  if (!arkManifest.value) return "";
  const total = arkItems(
    arkManifest.value,
    arkCategory.value,
    arkSub.value,
    arkQuery.value,
    Number.MAX_SAFE_INTEGER,
  ).length;
  return `${total} model${total === 1 ? "" : "s"}`;
});

// Counter:Side: one manifest with 13 categories, grouped into four picker
// groups (employees, illustrations, trophies, effects/UI).
const csManifest = ref<CsManifest | null>(null);
const csLoading = ref(false);
const csQuery = ref("");
const csGroup = ref<CsGroupId>("employees");
const csCategory = ref("");
const isCounter = computed(() => persona.value?.path.startsWith("counter/") ?? false);
const csCategoryOptions = computed(() =>
  csManifest.value ? csCategories(csManifest.value, csGroup.value) : [],
);
const csResults = computed(() =>
  csManifest.value
    ? csItems(csManifest.value, csGroup.value, csCategory.value, csQuery.value, 50)
    : [],
);
const csChoices = computed<ComboItem[]>(() =>
  csResults.value.map((item) => ({
    key: `${item.model.bundle}/${item.model.variant}`,
    label: item.label,
    hint: item.hint,
  })),
);
const csCount = computed(() => {
  if (csLoading.value) return "Loading Counter:Side models\u2026";
  if (!csManifest.value) return "";
  const total = csItems(
    csManifest.value,
    csGroup.value,
    csCategory.value,
    csQuery.value,
    Number.MAX_SAFE_INTEGER,
  ).length;
  return `${total} model${total === 1 ? "" : "s"}`;
});

// Trickcal: the API supplies the roster, while asset names come from the
// character name plus the small exception table in spine/trickcal.ts.
const trickcalCharacters = ref<TrickcalCharacter[]>([]);
const trickcalLoading = ref(false);
const trickcalRosterError = ref(false);
const trickcalQuery = ref("");
const trickcalId = ref("");
const trickcalSkins = ref<TrickcalSkin[]>([]);
const trickcalSkinsLoading = ref(false);
const trickcalNeedsFix = ref(false);
/** Guards a slow skin probe from overwriting a newer character choice. */
let trickcalProbeGeneration = 0;
/** Probed skin lists stay in memory for the session. */
const trickcalSkinCache = new Map<string, TrickcalSkin[]>();
const isTrickcal = computed(() => isTrickcalPath(persona.value?.path ?? ""));
const trickcalSelected = computed(
  () => trickcalCharacters.value.find((character) => character.id === trickcalId.value) ?? null,
);
const trickcalChoices = computed<ComboItem[]>(() =>
  trickcalItems(trickcalCharacters.value, trickcalQuery.value, 50).map((item) => ({
    key: item.character.id,
    label: item.label,
    hint: item.hint,
  })),
);
const trickcalCount = computed(() => {
  if (trickcalLoading.value) return "Loading Trickcal characters\u2026";
  if (!trickcalCharacters.value.length) return "";
  return `${trickcalCharacters.value.length} characters`;
});

/** The idol a character's shinycolors model points at, when it does. */
function idolForModel(model: string): string {
  const parsed = parseShinyModel(model);
  if (!parsed) return "";
  if (parsed.kind === "idol") return parsed.idolId;
  const enza = parsed.kind === "enza" ? parsed.enzaId : enzaIdFromPath(parsed.path);
  return enza ? idolIdFromEnzaId(enza) ?? "" : "";
}

watch(
  [() => character.value?.name, () => settings.live2d],
  async ([name]) => {
    generation++;
    trickcalProbeGeneration++;
    preview?.destroy();
    preview = null;
    costumes.value = [];
    animations.value = [];
    status.value = "";
    error.value = false;
    trickcalNeedsFix.value = false;
    trickcalSkins.value = [];
    trickcalId.value = "";
    trickcalQuery.value = "";
    persona.value = name ? loadPersona(name) : null;
    live2dPreviewZoom.value = persona.value?.zoom ?? null;
    // A saved costume reopens on its own source; everything else keeps the
    // ShinyColors idol flow.
    const savedNikke = persona.value?.path.startsWith("nikke/") ?? false;
    const savedArk = persona.value?.path.startsWith("arknights/") ?? false;
    const savedCounter = persona.value?.path.startsWith("counter/") ?? false;
    const savedTrickcal = isTrickcalPath(persona.value?.path ?? "");
    source.value = savedNikke
      ? "nikke"
      : savedArk
        ? "ark"
        : savedCounter
          ? "counter"
          : savedTrickcal
            ? "trickcal"
            : "shiny";
    // Rendering off (low-end GPU / crash fallback): keep the saved choice but
    // load and preview nothing until it is turned back on.
    if (!settings.live2d) return;
    if (savedNikke) void loadNikkeManifest();
    if (savedTrickcal) {
      await loadTrickcalRoster();
      const target = parseTrickcalPath(persona.value?.path ?? "");
      const match = target
        ? trickcalCharacters.value.find((entry) => trickcalFolder(entry) === target.folder)
        : undefined;
      trickcalId.value = match?.id ?? "";
      if (match) void loadTrickcalSkins(match);
      if (persona.value) await showPersona(persona.value);
      return;
    }
    if (savedArk) {
      await loadArkManifest();
      const folder = arkFolderFromPath(persona.value?.path ?? "");
      const entry = folder ? arkManifest.value?.data[folder] : undefined;
      if (entry) {
        arkCategory.value = arkCategoryOf(entry);
        arkSub.value = arkSubForEntry(entry);
      }
      if (persona.value) await showPersona(persona.value);
      return;
    }
    if (savedCounter) {
      await loadCounterManifest();
      const target = counterTargetFromPath(persona.value?.path ?? "");
      const model =
        target && csManifest.value
          ? csModelFor(csManifest.value, target.bundle, target.variant)
          : undefined;
      if (model) {
        csGroup.value = csGroupOf(model.category);
        csCategory.value = model.category;
      }
      if (persona.value) await showPersona(persona.value);
      return;
    }
    // Selecting a character lands on her costumes: resolve the idol from the
    // char.ini model, the saved persona, or the character's own name.
    let idol = name ? idolForModel(character.value?.model ?? "") : "";
    if (!idol && persona.value && !savedNikke) idol = idolIdFromEnzaId(persona.value.enzaId) ?? "";
    idolId.value = savedNikke ? "" : idol;
    if (!name) return;
    if (savedNikke) {
      if (persona.value) await showPersona(persona.value);
      return;
    }
    await loadIdols();
    if (!idolId.value && idols.value.length > 0) {
      idolId.value = findIdolByName(idols.value, name)?.idolId ?? "";
    }
    if (idolId.value) await loadDresslist();
    if (persona.value) await showPersona(persona.value);
  },
  { immediate: true },
);

/** The idol roster for the menu; loaded once (cache-first). */
async function loadIdols() {
  if (idols.value.length > 0) return;
  try {
    idols.value = await fetchIdollist();
  } catch {
    // The menu stays empty; a model-derived idol still auto-loads costumes.
  }
}

async function loadDresslist() {
  const idol = idolId.value.trim();
  if (!/^\d+$/.test(idol)) {
    status.value = "Enter a ShinyColors idol ID (e.g. 26).";
    error.value = true;
    return;
  }
  busy.value = true;
  error.value = false;
  try {
    costumes.value = await fetchDresslist(idol);
    status.value = costumes.value.length ? "Pick a costume below." : "That idol has no costumes.";
  } catch (failure) {
    costumes.value = [];
    status.value = failure instanceof Error ? failure.message : "Could not load the dress list.";
    error.value = true;
  } finally {
    busy.value = false;
  }
}

async function selectCostume(asset: DressAsset, dressName: string) {
  const enzaId = enzaIdFromPath(asset.path);
  const name = character.value?.name;
  if (!enzaId || !name) {
    status.value = "That costume has no usable ID.";
    error.value = true;
    return;
  }
  const next: SpinePersona = {
    enzaId,
    path: asset.path,
    label: dressName,
    body: "wait",
    overlays: [],
    // A new costume starts at 100%: the old zoom belonged to the old outfit.
    zoom: ZOOM_DEFAULT,
  };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

/** The host's Nikke costume list (one request per session). */
async function loadNikkeManifest() {
  if (nikke.value.length || nikkeLoading.value) return;
  nikkeLoading.value = true;
  try {
    nikke.value = await fetchNikkeManifest();
    if (!nikke.value.length) status.value = "The Nikke costume list is empty.";
  } catch (failure) {
    status.value = failure instanceof Error ? failure.message : "Could not load the Nikke costume list.";
    error.value = true;
  } finally {
    nikkeLoading.value = false;
  }
}

/** The Ark-Models manifest: operators, enemies and illustrations. */
async function loadArkManifest() {
  if (arkManifest.value || arkLoading.value) return;
  arkLoading.value = true;
  try {
    arkManifest.value = await fetchArkManifest();
  } catch (failure) {
    status.value = failure instanceof Error ? failure.message : "Could not load the Arknights models.";
    error.value = true;
  } finally {
    arkLoading.value = false;
  }
}

/** Switches the Arknights category and resets its sub-filter and search. */
function setArkCategory(category: ArkCategoryId) {
  arkCategory.value = category;
  arkSub.value = ARK_SUBCATEGORIES[category][0]?.id ?? "all";
  arkQuery.value = "";
}

function setArkSub(sub: ArkSubId) {
  arkSub.value = sub;
  arkQuery.value = "";
}

/** Applies an Ark-Models entry as the character's persona. */
async function selectArknights(folder: string) {
  const name = character.value?.name;
  const entry = arkManifest.value?.data[folder];
  if (!name || !entry) return;
  const next: SpinePersona = {
    enzaId: folder,
    path: arknightsPath(folder),
    label: arkLabel(entry),
    body: "idle",
    overlays: [],
    zoom: ZOOM_DEFAULT,
  };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

function pickArk(item: ComboItem) {
  void selectArknights(String(item.key));
}

/** The Counter:Side manifest (13 categories), loaded once per session. */
async function loadCounterManifest() {
  if (csManifest.value || csLoading.value) return;
  csLoading.value = true;
  try {
    csManifest.value = await fetchCsManifest();
  } catch (failure) {
    status.value = failure instanceof Error ? failure.message : "Could not load the Counter:Side models.";
    error.value = true;
  } finally {
    csLoading.value = false;
  }
}

/** Switches the Counter:Side picker group and clears its category/search. */
function setCsGroup(group: CsGroupId) {
  csGroup.value = group;
  csCategory.value = "";
  csQuery.value = "";
}

function setCsCategory(category: string) {
  csCategory.value = category;
  csQuery.value = "";
}

/** Applies a Counter:Side archive model as the character's persona. */
async function selectCounter(bundle: string, variant: string) {
  const name = character.value?.name;
  const model = csManifest.value ? csModelFor(csManifest.value, bundle, variant) : undefined;
  if (!name || !model) return;
  const next: SpinePersona = {
    enzaId: `${model.bundle}/${model.variant}`,
    path: counterPath(model.bundle, model.variant),
    label: model.displayName || model.name,
    body: "idle",
    overlays: [],
    zoom: ZOOM_DEFAULT,
  };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

function pickCounter(item: ComboItem) {
  const key = String(item.key);
  const slash = key.indexOf("/");
  if (slash <= 0) return;
  void selectCounter(key.slice(0, slash), key.slice(slash + 1));
}

/** Loads the Trickcal API roster; the local character list is not duplicated. */
async function loadTrickcalRoster() {
  if (trickcalCharacters.value.length || trickcalLoading.value) return;
  trickcalLoading.value = true;
  trickcalRosterError.value = false;
  try {
    trickcalCharacters.value = await fetchTrickcalCharacters();
    if (!trickcalCharacters.value.length) trickcalRosterError.value = true;
  } catch {
    trickcalRosterError.value = true;
  } finally {
    trickcalLoading.value = false;
  }
}

/** Probes the selected character's skin URLs and shows only the ones found. */
async function loadTrickcalSkins(character: TrickcalCharacter) {
  const probe = ++trickcalProbeGeneration;
  const wasNeedsFix = trickcalNeedsFix.value;
  trickcalNeedsFix.value = false;
  const cached = trickcalSkinCache.get(character.id);
  if (cached) {
    trickcalSkinsLoading.value = false;
    trickcalSkins.value = cached;
    if (!cached.length) {
      trickcalNeedsFix.value = true;
      status.value = trickcalNeedsFixMessage(character, "No Live2D files were found.");
      error.value = true;
    } else if (wasNeedsFix) {
      status.value = "";
      error.value = false;
    }
    return;
  }
  trickcalSkins.value = [];
  trickcalSkinsLoading.value = true;
  try {
    const skins = await probeTrickcalSkins(character);
    if (probe !== trickcalProbeGeneration) return;
    // Cache hits only: a transient miss should be retryable next time.
    if (skins.length) trickcalSkinCache.set(character.id, skins);
    trickcalSkins.value = skins;
    if (!skins.length) {
      trickcalNeedsFix.value = true;
      status.value = trickcalNeedsFixMessage(character, "No Live2D files were found.");
      error.value = true;
    } else if (wasNeedsFix) {
      status.value = "";
      error.value = false;
    }
  } catch {
    if (probe !== trickcalProbeGeneration) return;
    trickcalNeedsFix.value = true;
    status.value = trickcalNeedsFixMessage(character, "The skin list could not be checked.");
    error.value = true;
  } finally {
    if (probe === trickcalProbeGeneration) trickcalSkinsLoading.value = false;
  }
}

/** Selects a Trickcal character and starts probing her skins. */
function pickTrickcal(item: ComboItem) {
  const character = trickcalCharacters.value.find((entry) => entry.id === String(item.key));
  if (!character) return;
  trickcalId.value = character.id;
  void loadTrickcalSkins(character);
}

/** Whether the current persona already uses this skin. */
function isTrickcalSkinActive(skin: TrickcalSkin): boolean {
  const selected = trickcalSelected.value;
  return !!selected && persona.value?.path === trickcalPath(trickcalFolder(selected), skin.stem);
}

/** Applies one Trickcal skin as the character's persona. */
async function selectTrickcalSkin(skin: TrickcalSkin) {
  const selected = trickcalSelected.value;
  const name = character.value?.name;
  if (!selected || !name) return;
  const next: SpinePersona = {
    enzaId: `${selected.id}/${skin.stem}`,
    path: trickcalPath(trickcalFolder(selected), skin.stem),
    label: `${selected.name} - ${skin.label}`,
    body: TRICKCAL_DEFAULT_BODY,
    overlays: [],
    zoom: ZOOM_DEFAULT,
  };
  persona.value = next;
  trickcalNeedsFix.value = false;
  savePersona(name, next);
  await showPersona(next);
}

/** Switches the costume source shown in the tab. */
function switchSource(next: PersonaSource) {
  source.value = next;
  if (next === "nikke") {
    void loadNikkeManifest();
    return;
  }
  if (next === "ark") {
    void loadArkManifest();
    return;
  }
  if (next === "counter") {
    void loadCounterManifest();
    return;
  }
  if (next === "trickcal") {
    void loadTrickcalRoster().then(() => {
      if (trickcalId.value || !character.value) return;
      const match = findTrickcalByName(trickcalCharacters.value, character.value.name);
      if (match) {
        trickcalId.value = match.id;
        void loadTrickcalSkins(match);
      }
    });
    return;
  }
  const name = character.value?.name;
  if (!name) return;
  void loadIdols().then(() => {
    if (!idolId.value) {
      idolId.value = (character.value ? idolForModel(character.value.model ?? "") : "") || findIdolByName(idols.value, name)?.idolId || "";
    }
    if (idolId.value) void loadDresslist();
  });
}

/** Applies a Nikke costume from the manifest (current pose when one is set). */
async function selectNikke(id: string, pose: NikkePose, label?: string) {
  const name = character.value?.name;
  if (!name) return;
  const path = nikkeCostumePath(id, pose);
  const parsed = parseNikkePath(path);
  if (!parsed) return;
  const costume = nikke.value.find((entry) => entry.id.toLowerCase() === id.toLowerCase());
  const next: SpinePersona = {
    enzaId: parsed.stem,
    path,
    label: label ?? costume?.name ?? id,
    body: "idle",
    overlays: [],
    zoom: ZOOM_DEFAULT,
  };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

/** Re-loads the current Nikke costume in another pose, keeping her body mix. */
async function changeNikkePose(pose: NikkePose) {
  const current = persona.value;
  const parsed = current ? parseNikkePath(current.path) : null;
  if (!current || !parsed || parsed.pose === pose) return;
  const name = character.value?.name;
  if (!name) return;
  const path = nikkeCostumePath(parsed.id, pose);
  const nextParsed = parseNikkePath(path);
  if (!nextParsed) return;
  const next: SpinePersona = { ...current, enzaId: nextParsed.stem, path };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

function pickNikke(item: ComboItem) {
  void selectNikke(String(item.key), nikkePose.value);
}

/**
 * Turns local Live2D rendering off/on. Off is the low-end-GPU (and crash)
 * fallback: the player stays connected and their messages still carry the
 * costume, but this browser renders sprites instead of skeletons.
 */
function toggleLive2d() {
  const enable = !settings.live2d;
  setSetting("live2d", enable);
  if (enable) return; // the watcher above reloads this tab's preview
  generation++;
  preview?.destroy();
  preview = null;
  live2dPreviewZoom.value = null;
  // Stand any courtroom canvases down now; the next message uses sprites.
  window.dispatchEvent(new CustomEvent("live2d:disabled", { detail: "turned off in the Live2D tab" }));
}

async function showPersona(selection: SpinePersona) {
  // Rendering off: the choice can still be stored, but nothing is loaded.
  if (!settings.live2d) return;
  const current = ++generation;
  busy.value = true;
  error.value = false;
  // Jump back to the preview immediately: the costume list can be long and the
  // skeleton load takes a moment, so don't make the user wait for it to end.
  scrollToPreview();
  await nextTick();
  try {
    const { SpinePreview: Preview } = await import("../../spine/preview");
    if (!canvas.value) return;
    preview ??= new Preview();
    const urls = selection.path.startsWith("arknights/")
      ? { ...(await resolveArkCostume(selection.path)).urls, pma: true }
      : selection.path.startsWith("counter/")
        ? (await resolveCounterCostume(selection.path)).urls
        : selection.path.startsWith("nikke/")
          ? nikkeUrls(selection.path)
          : selection.path.startsWith("trickcal/")
            ? (await resolveTrickcalCostume(selection.path)).urls
            : spineDataUrls(selection.path);
    const result = await preview.show(
      canvas.value,
      urls,
      clampZoom(selection.zoom ?? ZOOM_DEFAULT) / 100,
      {
        body: selection.body,
        overlays: selection.overlays,
        pivotY: previewPivot(),
        offset: draft.pair.offset,
      },
    );
    if (current !== generation) return;
    animations.value = result.animations;
    const available = new Set(result.animations.map((a) => a.name));
    const body = available.has(selection.body) ? selection.body : (resolveIdle(result.animations) ?? result.animations[0]?.name);
    const overlays = onePerCategory(
      selection.overlays.filter((name) => available.has(name) && overlayCategory(name)),
    );
    const normalized: SpinePersona = {
      ...selection,
      body: body ?? "wait",
      overlays,
      zoom: clampZoom(selection.zoom ?? ZOOM_DEFAULT),
    };
    persona.value = normalized;
    live2dPreviewZoom.value = normalized.zoom ?? ZOOM_DEFAULT;
    if (character.value) savePersona(character.value.name, normalized);
    trickcalNeedsFix.value = false;
    status.value = "";
    // Preview first: after picking a costume, scroll back to the top so the
    // preview and animation buttons are in view (both possibly-scrolling
    // containers are reset; which one scrolls depends on the panel layout).
    await nextTick();
    scrollToPreview();
  } catch (failure) {
    if (current !== generation) return;
    animations.value = [];
    if (isTrickcalPath(selection.path)) {
      const target = parseTrickcalPath(selection.path);
      const owner =
        trickcalSelected.value ??
        (target
          ? trickcalCharacters.value.find((entry) => trickcalFolder(entry) === target.folder) ?? null
          : null);
      trickcalNeedsFix.value = true;
      status.value = trickcalNeedsFixMessage(owner, "The model failed to load.");
    } else {
      status.value = failure instanceof Error ? failure.message : "Could not load that costume.";
    }
    error.value = true;
  } finally {
    if (current === generation) busy.value = false;
  }
}

function pickBody(name: string) {
  const current = persona.value;
  if (!current) return;
  const next = { ...current, body: name };
  preview?.setMix(name, next.overlays);
  persona.value = next;
  if (character.value) savePersona(character.value.name, next);
}

/**
 * Applies a zoom percent to the persona: saved for the character and sent on
 * the wire, so your own courtroom and everyone else's render it the same.
 */
function applyZoom(value: number) {
  const current = persona.value;
  if (locked.value || !current) return;
  const next = { ...current, zoom: clampZoom(value) };
  persona.value = next;
  live2dPreviewZoom.value = next.zoom ?? ZOOM_DEFAULT;
  if (character.value) savePersona(character.value.name, next);
  preview?.setZoom(next.zoom! / 100);
}

/** Slider (`input`) and number field (`change`) both land here. */
function onZoomInput(event: Event) {
  const input = event.target as HTMLInputElement | null;
  if (input) applyZoom(Number(input.value));
}

/** One overlay per category, radio-style; `""` clears the category. */
function pickOverlay(category: OverlayCategory, name: string) {
  const current = persona.value;
  if (!current) return;
  const previous = current.overlays.find((overlay) => overlayCategory(overlay) === category);
  if (previous === name) return;
  const overlays = current.overlays.filter((overlay) => overlayCategory(overlay) !== category);
  if (name) overlays.push(name);
  const next = { ...current, overlays };
  preview?.setMix(next.body, overlays);
  persona.value = next;
  if (character.value) savePersona(character.value.name, next);
}

function clearPersona() {
  generation++;
  // Only drop the skeleton; destroying the PIXI app would leave the canvas
  // without a usable WebGL context and the tab couldn't preview again.
  preview?.clear();
  animations.value = [];
  persona.value = null;
  live2dPreviewZoom.value = null;
  trickcalNeedsFix.value = false;
  if (character.value) savePersona(character.value.name, null);
  status.value = "Back to sprite emotes for this character.";
  error.value = false;
}

/** Scrolls the tab's scrollable container(s) back to the preview. */
function scrollToPreview() {
  panelEl.value?.scrollTo({ top: 0 });
  // Depending on the layout, the App panel wrapper may be the scroller.
  panelEl.value?.closest<HTMLElement>(".panel")?.scrollTo({ top: 0 });
}

watch(
  () => [draft.pair.offset.x, draft.pair.offset.y] as const,
  ([x, y]) => preview?.setOffset({ x, y }),
);

watch(canvas, (element) => {
  previewObserver?.disconnect();
  if (!element) return;
  previewObserver = new ResizeObserver(() => {
    if (!canvas.value) return;
    preview?.setPivot(previewPivot());
    preview?.resize(canvas.value.clientWidth, canvas.value.clientHeight);
  });
  previewObserver.observe(element);
});

onBeforeUnmount(() => {
  generation++;
  preview?.destroy();
  previewObserver?.disconnect();
});
</script>

<template>
  <div ref="panelEl" class="live2d">
    <div class="render-row">
      <span class="muted">Live2D rendering</span>
      <button
        class="btn"
        :class="{ 'btn-primary': !settings.live2d }"
        type="button"
        data-live2d-toggle
        :title="settings.live2d ? 'Skip all Live2D rendering (for low-end GPUs)' : 'Render Live2D characters again'"
        @click="toggleLive2d"
      >
        {{ settings.live2d ? "Disable Live2D" : "Enable Live2D" }}
      </button>
    </div>
    <p v-if="!settings.live2d" class="muted" data-live2d-off>
      Live2D is off for this browser — for low-end GPUs, or after a graphics
      crash. Your messages still carry your costume for everyone else; this
      client shows 2D sprites until you turn rendering back on.
    </p>
    <template v-else-if="!character">
      <p class="empty muted">
        Pick a character first — then choose her Live2D costume and animation here.
      </p>
    </template>
    <template v-else>
      <div class="persona-head">
        <p class="muted" data-live2d-current>
          <template v-if="persona">
            <strong>{{ persona.label }}</strong> · {{ persona.body }}<template v-if="persona.overlays.length"> + {{ persona.overlays.join(", ") }}</template>
          </template>
          <template v-else>No costume picked yet — choose one below.</template>
        </p>
        <button v-if="persona" class="btn btn-exit" data-live2d-clear @click="clearPersona">
          Exit Live2D (use sprites)
        </button>
      </div>

      <div class="sources" role="group" aria-label="Live2D source">
        <button
          class="btn"
          :class="{ 'btn-primary': source === 'shiny' }"
          type="button"
          data-live2d-source="shiny"
          @click="switchSource('shiny')"
        >
          ShinyColors
        </button>
        <button
          class="btn"
          :class="{ 'btn-primary': source === 'nikke' }"
          type="button"
          data-live2d-source="nikke"
          @click="switchSource('nikke')"
        >
          Nikke
        </button>
        <button
          class="btn"
          :class="{ 'btn-primary': source === 'ark' }"
          type="button"
          data-live2d-source="arknights"
          @click="switchSource('ark')"
        >
          Arknights
        </button>
        <button
          class="btn"
          :class="{ 'btn-primary': source === 'counter' }"
          type="button"
          data-live2d-source="counter"
          @click="switchSource('counter')"
        >
          Counter:Side
        </button>
        <button
          class="btn"
          :class="{ 'btn-primary': source === 'trickcal' }"
          type="button"
          data-live2d-source="trickcal"
          @click="switchSource('trickcal')"
        >
          Trickcal
        </button>
      </div>

      <p
        v-if="status"
        :class="error ? 'danger-text' : 'muted'"
        role="status"
        data-live2d-status
        :data-live2d-needs-fix="trickcalNeedsFix ? 'true' : undefined"
      >{{ status }}</p>
      <div class="preview-stage" :class="{ locked }">
        <canvas
          ref="canvas"
          class="preview"
          aria-label="Live2D preview (drag to position, scroll or pinch to zoom)"
          data-live2d-preview
          :data-live2d-preview-zoom="zoom"
          :data-live2d-preview-x="draft.pair.offset.x"
          :data-live2d-preview-y="draft.pair.offset.y"
          :data-live2d-preview-locked="locked ? 'true' : 'false'"
          @pointerdown="startPointer"
          @pointermove="movePointer"
          @pointerup="endPointer"
          @pointercancel="endPointer"
          @wheel.prevent="zoomPreview"
          @dblclick="resetView"
        ></canvas>
        <span class="preview-readout" data-live2d-preview-readout>
          {{ draft.pair.offset.x }}%, {{ draft.pair.offset.y }}% · {{ zoom }}%
        </span>
      </div>
      <p class="preview-hint muted">
        Drag to position, scroll or pinch to zoom. These are the values sent with your next
        IC message.
        <button
          class="btn"
          type="button"
          data-live2d-lock
          :aria-pressed="locked"
          :class="{ 'btn-primary': locked }"
          @click="locked = !locked"
        >
          {{ locked ? "Unlock offset & zoom" : "Lock offset & zoom" }}
        </button>
        <button class="btn" type="button" data-live2d-view-reset :disabled="locked" @click="resetView">
          Reset position &amp; zoom
        </button>
      </p>
      <section v-if="persona" class="group">
        <h3>
          Zoom <span class="muted">({{ zoom }}%)</span>
          <span class="muted">· other players see it too</span>
        </h3>
        <div class="zoom-row">
          <input
            class="zoom-range"
            type="range"
            :min="ZOOM_MIN"
            :max="ZOOM_MAX"
            step="5"
            :value="zoom"
            :disabled="locked"
            data-live2d-zoom-range
            aria-label="Live2D zoom percent"
            @input="onZoomInput"
          />
          <input
            class="input zoom-number"
            type="number"
            :min="ZOOM_MIN"
            :max="ZOOM_MAX"
            step="5"
            :value="zoom"
            :disabled="locked"
            data-live2d-zoom
            aria-label="Live2D zoom percent (number)"
            @change="onZoomInput"
          />
          <span class="muted">%</span>
        </div>
      </section>
      <template v-if="animations.length">
        <section class="group">
          <h3>Body animation <span class="muted">(one at a time)</span></h3>
          <div class="buttons">
            <button
              v-for="animation in bodyAnimations"
              :key="animation.name"
              class="btn"
              :class="{ 'btn-primary': currentBody === animation.name }"
              :data-live2d-body="animation.name"
              @click="pickBody(animation.name)"
            >
              {{ animation.name }}
            </button>
          </div>
        </section>
        <section v-if="overlayGroups.length" class="group">
          <h3>Overlays <span class="muted">(one per row, merges with the body)</span></h3>
          <div v-for="group in overlayGroups" :key="group.category" class="check-row">
            <span class="field-label">{{ group.label }}</span>
            <label class="check">
              <input
                type="radio"
                :name="`live2d-${group.category}`"
                :checked="!group.current"
                :data-live2d-overlay-none="group.category"
                @change="pickOverlay(group.category, '')"
              />
              None
            </label>
            <label v-for="animation in group.animations" :key="animation.name" class="check">
              <input
                type="radio"
                :name="`live2d-${group.category}`"
                :checked="group.current === animation.name"
                :data-live2d-overlay="animation.name"
                @change="pickOverlay(group.category, animation.name)"
              />
              {{ animation.name }}
            </label>
          </div>
        </section>
      </template>
      <section v-if="source === 'shiny'" class="group">
        <h3>Costume</h3>
        <div class="inline">
          <select
            v-model="idolId"
            class="input"
            aria-label="ShinyColors idol"
            data-live2d-idol
            @change="loadDresslist"
          >
            <option value="">Choose an idol…</option>
            <option v-for="idol in idols" :key="idol.idolId" :value="idol.idolId">{{ idolLabel(idol) }}</option>
          </select>
        </div>
        <div v-if="costumes.length" class="costumes">
          <div v-for="entry in costumes" :key="entry.enzaId + entry.dressName" class="dress">
            <span class="field-label">{{ entry.dressName }}</span>
            <div class="buttons">
              <button
                v-for="asset in entry.assets"
                :key="asset.path"
                class="btn"
                :class="{ 'btn-primary': persona?.path === asset.path }"
                :data-live2d-costume="asset.type"
                @click="selectCostume(asset, entry.dressName)"
              >
                {{ dressLabel(asset.type) }}
              </button>
            </div>
          </div>
        </div>
      </section>
      <section v-if="source === 'nikke'" class="group">
        <h3>Nikke costume</h3>
        <ComboBox
          v-model="nikkeQuery"
          :items="nikkeItems"
          label="Nikke costumes"
          placeholder="Search Nikke costumes…"
          :empty-text="nikkeLoading ? 'Loading Nikke costumes…' : 'No Nikke costumes match.'"
          @pick="pickNikke"
        />
        <div v-if="isNikke" class="buttons" role="group" aria-label="Nikke pose">
          <button
            v-for="pose in NIKKE_POSES"
            :key="pose.pose"
            class="btn"
            :class="{ 'btn-primary': nikkePose === pose.pose }"
            type="button"
            :data-live2d-pose="pose.pose"
            @click="changeNikkePose(pose.pose)"
          >
            {{ pose.label }}
          </button>
        </div>
        <p v-if="persona && !isNikke" class="muted">Pick a costume to use her in court.</p>
      </section>
      <section v-if="source === 'ark'" class="group">
        <h3>Arknights model</h3>
        <div class="sources" role="group" aria-label="Arknights category">
          <button
            v-for="category in ARK_CATEGORIES"
            :key="category.id"
            class="btn"
            :class="{ 'btn-primary': arkCategory === category.id }"
            type="button"
            :data-live2d-ark-category="category.id"
            @click="setArkCategory(category.id)"
          >
            {{ category.label }}
          </button>
        </div>
        <div v-if="arkSubcategories.length" class="sources" role="group" aria-label="Arknights subcategory">
          <button
            v-for="sub in arkSubcategories"
            :key="sub.id"
            class="btn"
            :class="{ 'btn-primary': arkSub === sub.id }"
            type="button"
            :data-live2d-ark-sub="sub.id"
            @click="setArkSub(sub.id)"
          >
            {{ sub.label }}
          </button>
        </div>
        <ComboBox
          v-model="arkQuery"
          :items="arkChoices"
          label="Arknights models"
          placeholder="Search operators, enemies, illustrations..."
          :empty-text="arkLoading ? 'Loading Arknights models...' : 'No Arknights models match.'"
          @pick="pickArk"
        />
        <p class="muted" data-live2d-ark-count>{{ arkCount }}</p>
        <p v-if="isArk" class="muted">Streams this model's own animations; pick another body clip below.</p>
        <p v-else class="muted">Pick a model to use it in court.</p>
      </section>
      <section v-if="source === 'counter'" class="group">
        <h3>Counter:Side model</h3>
        <div class="sources" role="group" aria-label="Counter:Side group">
          <button
            v-for="group in CS_GROUPS"
            :key="group.id"
            class="btn"
            :class="{ 'btn-primary': csGroup === group.id }"
            type="button"
            :data-live2d-cs-group="group.id"
            @click="setCsGroup(group.id)"
          >
            {{ group.label }}
          </button>
        </div>
        <div class="sources" role="group" aria-label="Counter:Side category">
          <button
            class="btn"
            :class="{ 'btn-primary': csCategory === '' }"
            type="button"
            data-live2d-cs-category="all"
            @click="setCsCategory('')"
          >
            All
          </button>
          <button
            v-for="category in csCategoryOptions"
            :key="category.id"
            class="btn"
            :class="{ 'btn-primary': csCategory === category.id }"
            type="button"
            :data-live2d-cs-category="category.id"
            @click="setCsCategory(category.id)"
          >
            {{ category.label }} <span class="muted">({{ category.count }})</span>
          </button>
        </div>
        <ComboBox
          v-model="csQuery"
          :items="csChoices"
          label="Counter:Side models"
          placeholder="Search employees, illustrations, trophies..."
          :empty-text="csLoading ? 'Loading Counter:Side models...' : 'No Counter:Side models match.'"
          @pick="pickCounter"
        />
        <p class="muted" data-live2d-cs-count>{{ csCount }}</p>
        <p v-if="isCounter" class="muted">Streams this model's own animations; pick another body clip below.</p>
        <p v-else class="muted">Pick a model to use it in court.</p>
      </section>
      <section v-if="source === 'trickcal'" class="group" data-live2d-trickcal>
        <h3>Trickcal character</h3>
        <ComboBox
          v-model="trickcalQuery"
          :items="trickcalChoices"
          label="Trickcal characters"
          placeholder="Search Trickcal characters..."
          :empty-text="trickcalLoading ? 'Loading Trickcal characters...' : 'No Trickcal characters match.'"
          @pick="pickTrickcal"
        />
        <p class="muted" data-live2d-trickcal-count>{{ trickcalCount }}</p>
        <p v-if="trickcalRosterError" class="danger-text" data-live2d-trickcal-roster-error>
          Could not load the Trickcal character list.
        </p>
        <template v-if="trickcalSelected">
          <p class="muted">
            <strong>{{ trickcalSelected.name }}</strong> · #{{ trickcalSelected.id }}
            · {{ trickcalSelected.rarity }}
          </p>
          <p v-if="trickcalSkinsLoading" class="muted">Checking skins...</p>
          <div v-else-if="trickcalSkins.length" class="buttons" role="group" aria-label="Trickcal skins">
            <button
              v-for="skin in trickcalSkins"
              :key="skin.id"
              class="btn"
              :class="{ 'btn-primary': isTrickcalSkinActive(skin) }"
              type="button"
              :data-live2d-trickcal-skin="skin.id"
              @click="selectTrickcalSkin(skin)"
            >
              {{ skin.label }}
            </button>
          </div>
          <p v-else class="danger-text" data-live2d-trickcal-no-skins>
            No Live2D skins were found for this character.
          </p>
        </template>
        <p v-if="isTrickcal" class="muted">
          Streams this model's own animations; pick another body clip below.
        </p>
        <p v-else class="muted">Pick a character, then a skin to use it in court.</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.live2d {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 12px 0;
  overflow-y: auto;
}

.live2d::after {
  content: "";
  flex: none;
  height: max(18px, env(safe-area-inset-bottom));
}

.empty {
  margin: 16px 0;
  text-align: center;
}

.persona-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.render-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.persona-head p {
  margin: 0;
}

.sources {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn-exit {
  flex: none;
}

.inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.inline .input {
  flex: 1;
  min-width: 0;
}

.costumes {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.zoom-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zoom-range {
  flex: 1;
  min-width: 0;
  height: 28px;
  accent-color: var(--accent, #5b8cff);
}

.zoom-number {
  flex: none;
  width: 64px;
  text-align: right;
}

.dress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.preview-stage {
  position: relative;
  flex: none;
  width: min(100%, calc(320px * var(--aspect, 1.3333)));
  aspect-ratio: var(--aspect, 1.3333);
  margin: 0 auto;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: radial-gradient(circle at 50% 35%, #1b2030, #0d1016 70%);
}

.preview-stage.locked .preview,
.preview-stage.locked .preview:active {
  cursor: default;
}

.preview {
  display: block;
  width: 100%;
  height: 100%;
  background: transparent;
  cursor: grab;
  touch-action: none;
}

.preview:active {
  cursor: grabbing;
}

.preview-readout {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.6);
  color: #fff;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.preview-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  font-size: 12px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

h3 {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.buttons,
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.check-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.check-row .field-label {
  min-width: 44px;
}

.field-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.muted {
  color: var(--text-muted);
}

.danger-text {
  color: var(--danger);
}
</style>
