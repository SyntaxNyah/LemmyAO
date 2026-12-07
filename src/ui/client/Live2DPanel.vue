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
import ComboBox, { type ComboItem } from "../components/ComboBox.vue";
import { settings, setSetting } from "../../core/settings";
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

// Inspection camera for the preview canvas: drag pans, wheel zooms about the
// cursor, double-click (or the button) recenters. It is local to this canvas;
// the persona's sent zoom stays on the slider.
let cameraPanId: number | null = null;
let cameraPanX = 0;
let cameraPanY = 0;

/** Canvas-space coordinates of a pointer/wheel event. */
function previewPoint(event: MouseEvent): { x: number; y: number } {
  const element = canvas.value;
  if (!element) return { x: 0, y: 0 };
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function startCameraPan(event: PointerEvent) {
  if (event.button !== 0 || !canvas.value) return;
  canvas.value.setPointerCapture(event.pointerId);
  cameraPanId = event.pointerId;
  cameraPanX = event.clientX;
  cameraPanY = event.clientY;
}

function moveCameraPan(event: PointerEvent) {
  if (cameraPanId !== event.pointerId) return;
  preview?.panCamera(event.clientX - cameraPanX, event.clientY - cameraPanY);
  cameraPanX = event.clientX;
  cameraPanY = event.clientY;
}

function endCameraPan(event: PointerEvent) {
  if (cameraPanId === event.pointerId) cameraPanId = null;
}

/** Wheel over the preview zooms the camera where the cursor points. */
function zoomPreviewCamera(event: WheelEvent) {
  const point = previewPoint(event);
  preview?.zoomCamera(Math.exp(-event.deltaY * 0.0015), point.x, point.y);
}

function resetCameraView() {
  cameraPanId = null;
  preview?.resetCamera();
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

/** Which host the costume comes from: ShinyColors or Nikke. */
type PersonaSource = "shiny" | "nikke";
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
    preview?.destroy();
    preview = null;
    costumes.value = [];
    animations.value = [];
    status.value = "";
    error.value = false;
    persona.value = name ? loadPersona(name) : null;
    // A saved Nikke costume reopens on the Nikke source (its manifest drives
    // the picker); everything else keeps the ShinyColors idol flow.
    const savedNikke = persona.value?.path.startsWith("nikke/") ?? false;
    source.value = savedNikke ? "nikke" : "shiny";
    // Rendering off (low-end GPU / crash fallback): keep the saved choice but
    // load and preview nothing until it is turned back on.
    if (!settings.live2d) return;
    if (savedNikke) void loadNikkeManifest();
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

/** Switches the costume source shown in the tab. */
function switchSource(next: PersonaSource) {
  source.value = next;
  if (next === "nikke") {
    void loadNikkeManifest();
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
    const result = await preview.show(
      canvas.value,
      selection.path.startsWith("nikke/") ? nikkeUrls(selection.path) : spineDataUrls(selection.path),
      clampZoom(selection.zoom ?? ZOOM_DEFAULT) / 100,
    );
    if (current !== generation) return;
    animations.value = result.animations;
    const available = new Set(result.animations.map((a) => a.name));
    for (const name of result.checked) preview.toggle(name, false);
    const body = available.has(selection.body) ? selection.body : (resolveIdle(result.animations) ?? result.animations[0]?.name);
    const overlays = onePerCategory(
      selection.overlays.filter((name) => available.has(name) && overlayCategory(name)),
    );
    if (body) preview.toggle(body, true);
    for (const name of overlays) preview.toggle(name, true);
    const normalized: SpinePersona = {
      ...selection,
      body: body ?? "wait",
      overlays,
      zoom: clampZoom(selection.zoom ?? ZOOM_DEFAULT),
    };
    persona.value = normalized;
    if (character.value) savePersona(character.value.name, normalized);
    status.value = "";
    // Preview first: after picking a costume, scroll back to the top so the
    // preview and animation buttons are in view (both possibly-scrolling
    // containers are reset; which one scrolls depends on the panel layout).
    await nextTick();
    scrollToPreview();
  } catch (failure) {
    if (current !== generation) return;
    animations.value = [];
    status.value = failure instanceof Error ? failure.message : "Could not load that costume.";
    error.value = true;
  } finally {
    if (current === generation) busy.value = false;
  }
}

function pickBody(name: string) {
  const current = persona.value;
  if (!current) return;
  preview?.toggle(current.body, false);
  preview?.toggle(name, true);
  const next = { ...current, body: name };
  persona.value = next;
  if (character.value) savePersona(character.value.name, next);
}

/**
 * Applies a zoom percent to the persona: saved for the character and sent on
 * the wire, so your own courtroom and everyone else's render it the same.
 */
function applyZoom(value: number) {
  const current = persona.value;
  if (!current) return;
  const next = { ...current, zoom: clampZoom(value) };
  persona.value = next;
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
  if (previous) preview?.toggle(previous, false);
  if (name) preview?.toggle(name, true);
  const overlays = current.overlays.filter((overlay) => overlayCategory(overlay) !== category);
  if (name) overlays.push(name);
  const next = { ...current, overlays };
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

watch(canvas, (element) => {
  previewObserver?.disconnect();
  if (!element) return;
  previewObserver = new ResizeObserver(() => {
    if (canvas.value) preview?.resize(canvas.value.clientWidth, canvas.value.clientHeight);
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
      </div>

      <p v-if="status" :class="error ? 'danger-text' : 'muted'" role="status" data-live2d-status>{{ status }}</p>
      <canvas
        ref="canvas"
        class="preview"
        aria-label="Live2D preview (drag to pan, scroll to zoom)"
        data-live2d-preview
        @pointerdown="startCameraPan"
        @pointermove="moveCameraPan"
        @pointerup="endCameraPan"
        @pointercancel="endCameraPan"
        @wheel.prevent="zoomPreviewCamera"
        @dblclick="resetCameraView"
      ></canvas>
      <p class="camera-hint muted">
        Drag to pan, scroll to zoom. The camera is preview-only — the sent zoom is the slider below.
        <button class="btn" type="button" data-live2d-view-reset @click="resetCameraView">Reset view</button>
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

.preview {
  display: block;
  width: 100%;
  height: 260px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: radial-gradient(circle at 50% 35%, #1b2030, #0d1016 70%);
  cursor: grab;
  touch-action: none;
}

.preview:active {
  cursor: grabbing;
}

.camera-hint {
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
