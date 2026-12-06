<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { evidenceImages, evidenceUrl, loadEvidenceImages } from "../../core/evidence";
import EvidenceImage from "./EvidenceImage.vue";

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ pick: [name: string] }>();

const FIRST_BATCH = 120;
const query = ref("");
const search = ref<HTMLInputElement>();
const rendered = ref(FIRST_BATCH);
let fillTimer: ReturnType<typeof setTimeout> | undefined;

const tiles = computed(() => {
  const q = query.value.trim().toLowerCase();
  return evidenceImages.names.filter((name) => !q || name.toLowerCase().includes(q));
});

function renderRestSoon(delay: number) {
  rendered.value = FIRST_BATCH;
  clearTimeout(fillTimer);
  fillTimer = setTimeout(() => (rendered.value = Infinity), delay);
}

watch(query, () => renderRestSoon(200));
watch(open, async (isOpen) => {
  if (!isOpen) return;
  query.value = "";
  requestAnimationFrame(() => renderRestSoon(0));
  if (!evidenceImages.loaded && !evidenceImages.loading) void loadEvidenceImages();
  await nextTick();
  search.value?.focus();
});

function close() {
  open.value = false;
}

function pick(name: string) {
  emit("pick", name);
  close();
}

function randomize() {
  if (!tiles.value.length) return;
  pick(tiles.value[Math.floor(Math.random() * tiles.value.length)]);
}

onUnmounted(() => clearTimeout(fillTimer));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="overlay" @keydown.esc="close">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Choose an evidence image">
        <div class="toolbar">
          <input
            ref="search"
            v-model="query"
            class="input search"
            type="search"
            placeholder="Search evidence..."
            aria-label="Search evidence images"
            autocomplete="off"
          />
          <button class="btn" type="button" :disabled="!tiles.length" aria-label="Random evidence" @click="randomize">
            Random
          </button>
          <button class="icon-btn dismiss" type="button" aria-label="Close" title="Close" @click="close">✕</button>
        </div>

        <p class="hint">Loaded from the server's evidence folder. Pick an image for the evidence item.</p>

        <p v-if="!tiles.length" class="empty">
          {{ evidenceImages.loading ? "Loading evidence..." : "No evidence images match." }}
        </p>

        <ul v-else class="grid" role="listbox" aria-label="Evidence images">
          <li v-for="name in tiles.slice(0, rendered)" :key="name" class="tile" :data-evidence="name">
            <button class="pick" role="option" :aria-selected="false" :title="name" @click="pick(name)">
              <span class="thumb"><EvidenceImage :src="evidenceUrl(name)" :alt="name" /></span>
              <span class="file">{{ name }}</span>
            </button>
          </li>
        </ul>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: grid;
  place-items: center;
  padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
  background: rgb(0 0 0 / 0.55);
  backdrop-filter: blur(4px);
}

.sheet {
  display: flex;
  flex-direction: column;
  width: min(1100px, 100%);
  max-height: 100%;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  box-shadow: var(--shadow);
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.search {
  flex: 1;
  min-width: 0;
  width: auto;
}

.icon-btn {
  flex: none;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text-muted);
  font-size: 16px;
  cursor: pointer;
}

.dismiss {
  color: var(--danger);
  font-size: 18px;
  font-weight: 700;
}

.dismiss:hover {
  background: color-mix(in srgb, var(--danger) 15%, transparent);
}

.hint {
  margin: 0;
  padding: 8px 16px 0;
  color: var(--text-muted);
  font-size: 12px;
}

.empty {
  margin: 32px 16px;
  color: var(--text-muted);
  text-align: center;
}

.grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  align-items: start;
  gap: 10px;
  min-height: 0;
  margin: 0;
  padding: 12px 16px 16px;
  overflow-y: auto;
  list-style: none;
}

.tile {
  content-visibility: auto;
  contain-intrinsic-size: auto 130px;
}

.pick {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}

.pick:hover {
  border-color: var(--border);
  background: var(--surface-hover);
}

.pick:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.thumb {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.thumb :deep(img) {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.file {
  max-width: 100%;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  text-align: center;
  overflow-wrap: anywhere;
}

@media (max-width: 600px) {
  .toolbar {
    padding: 10px;
  }

  .hint {
    padding: 8px 10px 0;
  }

  .grid {
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 6px;
    padding: 10px;
  }
}
</style>
