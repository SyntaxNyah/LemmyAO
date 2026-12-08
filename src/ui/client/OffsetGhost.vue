<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { state } from "../../core/state";
import { settings } from "../../core/settings";
import { draft } from "../../core/commands";
import { buildEmoteUrls } from "../../utils/emoteUrls";
import { resolveGhostCostume, type GhostCostume } from "../../spine/ghost";
import { chatboxFloor } from "../../spine/zoom";
import { live2dPreviewZoom } from "./live2dPreview";
import type { SpinePreview } from "../../spine/preview";

const EMOTE_EXTENSIONS = [".gif", ".png", ".apng", ".webp", ".webp.static"];

const character = computed(() => state.self.character);

const urls = computed(() => {
  const current = character.value;
  const emote = current?.emotes[state.self.emoteIndex];
  if (!current || !emote) return [];
  return buildEmoteUrls(state.server.assetHost, EMOTE_EXTENSIONS, current.name.toLowerCase(), emote.anim, "(a)");
});

const attempt = ref(0);
watch(urls, () => (attempt.value = 0));
const src = computed(() => urls.value[attempt.value]);

// The costume the next message will stream (a Live2D persona or the char.ini
// spine model). Rendering it live in the ghost makes the Position pad preview
// the actual rig — zoom included — instead of a 2D sprite nobody will see.
const costume = shallowRef<GhostCostume | null>(null);
const layer = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const spineFailed = ref(false);
const spineReady = ref(false);
let preview: SpinePreview | null = null;
let observer: ResizeObserver | null = null;
/** Guards against an old costume finishing after a newer one was picked. */
let generation = 0;

const useSpine = computed(() => settings.live2d && !!costume.value && !spineFailed.value);

const readout = computed(() => {
  const base = `${draft.pair.offset.x}%, ${draft.pair.offset.y}%`;
  return costume.value ? `${base} · zoom ${costume.value.zoom}%` : base;
});

async function loadCostume() {
  const token = ++generation;
  preview?.destroy();
  preview = null;
  costume.value = null;
  spineFailed.value = false;
  spineReady.value = false;
  const current = character.value;
  if (!current || !settings.live2d) return;

  let resolved: GhostCostume | null = null;
  try {
    resolved = await resolveGhostCostume(
      { name: current.name, model: current.model },
      state.server.assetHost,
    );
  } catch {
    resolved = null;
  }
  if (token !== generation) return;
  if (!resolved) return;
  const zoom = live2dPreviewZoom.value ?? resolved.zoom;
  costume.value = { ...resolved, zoom };

  // The canvas mounts once `useSpine` flips; render into it on the next tick.
  await nextTick();
  const element = canvas.value;
  if (token !== generation || !element) return;
  try {
    const { SpinePreview: Preview } = await import("../../spine/preview");
    if (token !== generation) return;
    preview ??= new Preview();
    await preview.show(element, resolved.urls, zoom / 100, {
      body: resolved.body,
      overlays: resolved.overlays,
      // The layer is the untranslated stage box, like the courtroom slot.
      pivotY: chatboxFloor(layer.value ?? element),
      // The offset pans the rig inside the full-stage canvas (never the canvas).
      offset: { x: draft.pair.offset.x, y: draft.pair.offset.y },
    });
    if (token !== generation) return;
    // The pad may have moved while the skeleton was loading.
    preview.setOffset({ x: draft.pair.offset.x, y: draft.pair.offset.y });
    spineReady.value = true;
  } catch {
    if (token !== generation) return;
    spineFailed.value = true;
    preview?.destroy();
    preview = null;
  }
}

watch(
  () => [character.value?.name, character.value?.model, settings.live2d] as const,
  () => void loadCostume(),
  { immediate: true },
);

// The stage box can resize (panel layout, window) while the ghost is open.
watch(canvas, (element) => {
  observer?.disconnect();
  observer = null;
  if (!element) return;
  observer = new ResizeObserver(() => {
    const stage = layer.value ?? canvas.value;
    if (!preview || !canvas.value || !stage) return;
    preview.setPivot(chatboxFloor(stage));
    preview.resize(canvas.value.clientWidth, canvas.value.clientHeight);
  });
  observer.observe(element);
});

onBeforeUnmount(() => {
  generation++;
  observer?.disconnect();
  preview?.destroy();
  preview = null;
});

// The pad moves the ghost as the message will: sprites move their whole box;
// a spine rig pans inside a stationary full-stage canvas (a moving canvas
// would slice the rig at its edge — the old lobotomy cut).
const style = computed(() =>
  useSpine.value
    ? { transform: draft.flip ? `scale(-1, 1)` : undefined }
    : {
      left: `${draft.pair.offset.x}%`,
      top: `${draft.pair.offset.y}%`,
      transform: draft.flip ? `scale(-1, 1)` : undefined,
    },
);

// Dragging the pad re-pans the loaded rig live (no reload, no re-fit).
watch(
  () => [draft.pair.offset.x, draft.pair.offset.y] as const,
  ([x, y]) => preview?.setOffset({ x, y }),
);

// Wheel/pinch in the Live2D tab changes the sent zoom; keep the ghost in sync
// without reloading its costume.
watch(live2dPreviewZoom, (zoom) => {
  if (zoom == null || !costume.value) return;
  costume.value = { ...costume.value, zoom };
  preview?.setZoom(zoom / 100);
});
</script>

<template>
  <div
    v-if="useSpine || src"
    ref="layer"
    class="ghost-layer"
    :data-offset-ghost="useSpine ? 'spine' : 'sprite'"
    aria-hidden="true"
  >
    <div class="ghost" :style="style">
      <canvas
        v-if="useSpine"
        ref="canvas"
        class="ghost-canvas"
        :data-ghost-ready="spineReady ? 'true' : 'false'"
        :data-ghost-zoom="costume?.zoom"
      ></canvas>
      <img v-else :src="src" alt="" @error="attempt++" />
    </div>
    <span class="readout">{{ readout }}</span>
  </div>
</template>

<style scoped>
.ghost-layer {
  position: absolute;
  inset: 0;
  z-index: 50;
  overflow: hidden;
  pointer-events: none;
}

.ghost {
  position: absolute;
  width: 100%;
  height: 100%;
  opacity: 0.7;
  filter: drop-shadow(0 0 2px var(--accent));
}

.ghost img {
  position: absolute;
  top: 50%;
  left: 50%;
  height: 100%;
  transform: translate(-50%, -50%);
}

/* Fills the stage exactly, so its edge can't slice an offset/zoomed rig. */
.ghost-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.readout {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.6);
  color: #fff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
