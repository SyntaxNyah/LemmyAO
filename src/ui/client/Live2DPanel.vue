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
import type { SpineAnimation } from "../../spine/animations";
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

/** The idol a character's shinycolors model points at, when it does. */
function idolForModel(model: string): string {
  const parsed = parseShinyModel(model);
  if (!parsed) return "";
  if (parsed.kind === "idol") return parsed.idolId;
  const enza = parsed.kind === "enza" ? parsed.enzaId : enzaIdFromPath(parsed.path);
  return enza ? idolIdFromEnzaId(enza) ?? "" : "";
}

watch(
  () => character.value?.name,
  async (name) => {
    generation++;
    preview?.destroy();
    preview = null;
    costumes.value = [];
    animations.value = [];
    status.value = "";
    error.value = false;
    persona.value = name ? loadPersona(name) : null;
    // Selecting a character lands on her costumes: resolve the idol from the
    // char.ini model, the saved persona, or the character's own name.
    let idol = name ? idolForModel(character.value?.model ?? "") : "";
    if (!idol && persona.value) idol = idolIdFromEnzaId(persona.value.enzaId) ?? "";
    idolId.value = idol;
    if (!name) return;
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

async function showPersona(selection: SpinePersona) {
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
      spineDataUrls(selection.path),
      clampZoom(selection.zoom ?? ZOOM_DEFAULT) / 100,
    );
    if (current !== generation) return;
    animations.value = result.animations;
    const available = new Set(result.animations.map((a) => a.name));
    for (const name of result.checked) preview.toggle(name, false);
    const body = available.has(selection.body)
      ? selection.body
      : result.animations.find((a) => a.name.toLowerCase() === "wait")?.name ?? result.animations[0]?.name;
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
    <p v-if="!character" class="empty muted">
      Pick a character first — then choose her Live2D costume and animation here.
    </p>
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
      <p v-if="status" :class="error ? 'danger-text' : 'muted'" role="status" data-live2d-status>{{ status }}</p>
      <canvas ref="canvas" class="preview" aria-label="Live2D preview"></canvas>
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
      <section class="group">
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

.persona-head p {
  margin: 0;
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
