<script setup lang="ts">
import AssetImage from "./AssetImage.vue";
import { characterFolder } from "../../core/character";

export interface TileFolder {
  id: string;
  name: string;
  color: string;
}

const props = defineProps<{
  id: number;
  name: string;
  taken: boolean;
  current: boolean;
  favourite: boolean;
  wardrobe?: boolean;
  folders?: TileFolder[];
  folderId?: string;
}>();

const emit = defineEmits<{
  pick: [id: number];
  toggleFavourite: [name: string];
  move: [name: string, folderId: string];
  drag: [name: string];
}>();

const initials = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");

function startDrag(event: DragEvent) {
  if (!props.wardrobe) return;
  event.dataTransfer?.setData("text/plain", props.name);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  emit("drag", props.name);
}

function moveTo(event: Event) {
  emit("move", props.name, (event.target as HTMLSelectElement).value);
}
</script>

<template>
  <li
    class="tile"
    :class="{ taken, current }"
    :data-character-name="name"
    :draggable="wardrobe ? 'true' : undefined"
    @dragstart="startDrag"
    @dragend="$emit('drag', '')"
  >
    <button
      class="pick"
      role="option"
      :aria-selected="current"
      :aria-disabled="taken"
      :disabled="taken"
      :title="taken ? `${name} (taken)` : name"
      @click="emit('pick', id)"
    >
      <span class="icon">
        <AssetImage :base="`${characterFolder(name)}char_icon`" alt="" low-priority>
          <template #fallback>
            <span class="initials" aria-hidden="true">{{ initials(name) }}</span>
          </template>
        </AssetImage>
        <span v-if="taken" class="badge">Taken</span>
      </span>
      <span class="name">{{ name }}</span>
    </button>
    <button
      class="star"
      :class="{ on: favourite }"
      :aria-pressed="favourite"
      :aria-label="favourite ? `Remove ${name} from favorites` : `Add ${name} to favorites`"
      @click="emit('toggleFavourite', name)"
    >
      <span aria-hidden="true">&#9733;</span>
    </button>
    <select
      v-if="wardrobe"
      class="folder-select"
      :value="folderId ?? ''"
      :aria-label="`Folder for ${name}`"
      :title="`Move ${name} to a folder`"
      @click.stop
      @change="moveTo"
    >
      <option value="">Unfiled</option>
      <option v-for="folder in folders" :key="folder.id" :value="folder.id">
        {{ folder.name }}
      </option>
    </select>
  </li>
</template>

<style scoped>
.tile {
  position: relative;
  content-visibility: auto;
  contain-intrinsic-size: auto 124px;
}

.pick {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}

.pick:hover:not(:disabled) {
  border-color: var(--border);
  background: var(--surface-hover);
}

.current .pick {
  border-color: var(--accent);
}

.pick:disabled {
  cursor: not-allowed;
}

.icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.taken .icon img,
.taken .initials {
  filter: grayscale(1);
  opacity: 0.35;
}

.initials {
  color: var(--text-muted);
  font-size: 20px;
  font-weight: 700;
}

.badge {
  position: absolute;
  bottom: 3px;
  left: 50%;
  padding: 0 6px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.75);
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  transform: translateX(-50%);
}

.name {
  max-width: 100%;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  text-align: center;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.taken .name {
  color: var(--text-muted);
}

.star {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: transparent;
  font-size: 14px;
  cursor: pointer;
}

.tile:hover .star,
.star:focus-visible {
  color: var(--text-muted);
}

.star.on {
  color: var(--warn);
}

.folder-select {
  width: 100%;
  min-height: 28px;
  margin-top: 2px;
  padding: 2px 4px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.folder-select:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}

@media (pointer: coarse) {
  .star {
    color: var(--border);
  }

  .folder-select {
    min-height: var(--tap, 40px);
  }
}
</style>
