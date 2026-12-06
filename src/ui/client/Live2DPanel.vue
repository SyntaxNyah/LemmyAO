<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { state } from "../../core/state";
import {
  dressLabel,
  fetchDresslist,
  idolIdFromEnzaId,
  parseShinyModel,
  spineDataUrls,
  type DressAsset,
  type DressEntry,
} from "../../spine/shinycolors";
import { isOverlayAnimation, type SpineAnimation } from "../../spine/animations";
import { enzaIdFromPath, loadPersona, savePersona, type SpinePersona } from "../../spine/persona";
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
const idolId = ref("");
const busy = ref(false);
const status = ref("");
const error = ref(false);
const costumes = ref<DressEntry[]>([]);
const animations = ref<SpineAnimation[]>([]);
const canvas = ref<HTMLCanvasElement>();
let preview: SpinePreview | null = null;
let previewObserver: ResizeObserver | undefined;
/** Guards against an old costume finishing after a newer choice. */
let generation = 0;

const bodyAnimations = computed(() => animations.value.filter((a) => !isOverlayAnimation(a.name)));
const overlayAnimations = computed(() => animations.value.filter((a) => isOverlayAnimation(a.name)));
const currentBody = computed(() => persona.value?.body ?? "");
const currentOverlays = computed(() => persona.value?.overlays ?? []);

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
    idolId.value = name ? idolForModel(character.value?.model ?? "") : "";
    if (!name) return;
    if (idolId.value) await loadDresslist();
    if (persona.value) await showPersona(persona.value);
  },
  { immediate: true },
);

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
  const next: SpinePersona = { enzaId, path: asset.path, label: dressName, body: "wait", overlays: [] };
  persona.value = next;
  savePersona(name, next);
  await showPersona(next);
}

async function showPersona(selection: SpinePersona) {
  const current = ++generation;
  busy.value = true;
  error.value = false;
  await nextTick();
  try {
    const { SpinePreview: Preview } = await import("../../spine/preview");
    if (!canvas.value) return;
    preview ??= new Preview();
    const result = await preview.show(canvas.value, spineDataUrls(selection.path));
    if (current !== generation) return;
    animations.value = result.animations;
    const available = new Set(result.animations.map((a) => a.name));
    for (const name of result.checked) preview.toggle(name, false);
    const body = available.has(selection.body)
      ? selection.body
      : result.animations.find((a) => a.name.toLowerCase() === "wait")?.name ?? result.animations[0]?.name;
    const overlays = selection.overlays.filter((name) => available.has(name) && isOverlayAnimation(name));
    if (body) preview.toggle(body, true);
    for (const name of overlays) preview.toggle(name, true);
    const normalized: SpinePersona = { ...selection, body: body ?? "wait", overlays };
    persona.value = normalized;
    if (character.value) savePersona(character.value.name, normalized);
    status.value = "";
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

function toggleOverlay(name: string, on: boolean) {
  const current = persona.value;
  if (!current) return;
  preview?.toggle(name, on);
  const overlays = on ? [...new Set([...current.overlays, name])] : current.overlays.filter((o) => o !== name);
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
  <div class="live2d">
    <p v-if="!character" class="empty muted">
      Pick a character first — then choose her Live2D costume and animation here.
    </p>
    <template v-else>
      <p class="muted" data-live2d-current>
        Your messages render
        <strong>{{ persona?.label || "no costume yet" }}</strong>
        <template v-if="persona">
          with the <strong>{{ persona.body }}</strong> animation<template v-if="persona.overlays.length">
            plus {{ persona.overlays.join(", ") }}</template>.
        </template>
        <template v-else>.</template>
        Live2D-capable clients stream her from the ShinyColors API; others get the missing sprite.
      </p>
      <div class="inline">
        <input
          v-model="idolId"
          class="input"
          inputmode="numeric"
          placeholder="Idol ID, e.g. 26"
          aria-label="ShinyColors idol ID"
          data-live2d-idol
        />
        <button class="btn" :disabled="busy" data-live2d-load @click="loadDresslist">Load costumes</button>
        <button class="btn" :disabled="!persona" data-live2d-clear @click="clearPersona">Use sprites</button>
      </div>
      <p v-if="status" :class="error ? 'danger-text' : 'muted'" role="status" data-live2d-status>{{ status }}</p>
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
      <canvas ref="canvas" class="preview" aria-label="Live2D preview"></canvas>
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
        <section v-if="overlayAnimations.length" class="group">
          <h3>Overlays <span class="muted">(face, lip, eye — these merge)</span></h3>
          <div class="checks">
            <label v-for="animation in overlayAnimations" :key="animation.name" class="check">
              <input
                type="checkbox"
                :checked="currentOverlays.includes(animation.name)"
                @change="toggleOverlay(animation.name, ($event.target as HTMLInputElement).checked)"
              />
              {{ animation.name }}
            </label>
          </div>
        </section>
      </template>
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
  max-height: 32vh;
  overflow-y: auto;
  padding-right: 4px;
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
