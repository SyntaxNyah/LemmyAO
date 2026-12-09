<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { state } from "../../core/state";
import { getFavouriteCharacters, migrateFavouriteCharacters, setFavouriteCharacters } from "../../core/settings";
import { pickCharacter, sendOOC } from "../../core/commands";
import {
  emptyWardrobe,
  FOLDER_COLORS,
  folderFor as wardrobeFolderFor,
  getWardrobe,
  newFolderId,
  parseWardrobeText,
  setWardrobe,
  wardrobeFileText,
  type WardrobeData,
  type WardrobeFolder,
} from "../../core/wardrobe";
import downloadFile from "../../services/downloadFile";
import { charSelectOpen } from "./overlays";
import { orderCharacters, type CharacterChoice } from "./characterOrder";
import CharacterTile from "./CharacterTile.vue";

type View = "roster" | "wardrobe";
type Selection = "all" | "favorites" | "unfiled" | string;

const query = ref("");
const search = ref<HTMLInputElement>();
const favourites = ref(new Set<string>());
const view = ref<View>("roster");
const favouritesOnly = ref(false);

const wardrobe = ref<WardrobeData>(emptyWardrobe());
const selected = ref<Selection>("favorites");
const dragName = ref<string | null>(null);
const dragOver = ref<string | null>(null);
const newFolderName = ref("");
const newFolderColor = ref(FOLDER_COLORS[0]);
const renamingId = ref<string | null>(null);
const renameValue = ref("");
const wardrobeNotice = ref("");
const wardrobeError = ref(false);
const wardrobeInput = ref<HTMLInputElement>();
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

// Big rosters (thousands) render a first screenful, then the rest once the
// list is open or typing in the search pauses.
const FIRST_BATCH = 240;
const rendered = ref(FIRST_BATCH);
let fillTimer: ReturnType<typeof setTimeout> | undefined;
function renderRestSoon(delay: number) {
  rendered.value = FIRST_BATCH;
  clearTimeout(fillTimer);
  fillTimer = setTimeout(() => (rendered.value = Infinity), delay);
}
watch(query, () => renderRestSoon(180));
watch([view, selected, favouritesOnly], () => renderRestSoon(0));
watch(charSelectOpen, async (open) => {
  if (!open) return;
  requestAnimationFrame(() => renderRestSoon(0));
  const host = state.server.assetHost;
  favourites.value = state.characters.length
    ? migrateFavouriteCharacters(host, (id) => state.characters[id]?.name)
    : getFavouriteCharacters(host);
  wardrobe.value = getWardrobe(host);
  view.value = "roster";
  favouritesOnly.value = false;
  selected.value = "favorites";
  wardrobeNotice.value = "";
  query.value = "";
  await nextTick();
  search.value?.focus();
});

const host = () => state.server.assetHost;

function saveFavourites(next: Set<string>) {
  favourites.value = next;
  setFavouriteCharacters(host(), next);
}

function toggleFavourite(name: string) {
  const key = name.trim().toLowerCase();
  const next = new Set(favourites.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  saveFavourites(next);
}

function ensureFavourite(name: string) {
  const key = name.trim().toLowerCase();
  if (!favourites.value.has(key)) saveFavourites(new Set([...favourites.value, key]));
}

function persistWardrobe(next = wardrobe.value) {
  wardrobe.value = next;
  setWardrobe(host(), next);
}

function notify(message: string, error = false) {
  wardrobeNotice.value = message;
  wardrobeError.value = error;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (wardrobeNotice.value = ""), 3500);
}

const allChoices = computed<CharacterChoice[]>(() => {
  const favouriteOrder = new Map([...favourites.value].map((name, index) => [name, index]));
  return orderCharacters(
    state.characters.map((c, id) => {
      const name = c?.name ?? "";
      const order = favouriteOrder.get(name.trim().toLowerCase());
      return {
        id,
        name,
        taken: !!c?.taken,
        favourite: order !== undefined,
        favouriteOrder: order,
        current: state.self.charId === id,
      };
    }).filter((t) => t.name),
  );
});

const matches = (name: string) => {
  const q = query.value.trim().toLowerCase();
  return !q || name.toLowerCase().includes(q);
};

const rosterTiles = computed(() =>
  allChoices.value.filter((t) => (!favouritesOnly.value || t.favourite) && matches(t.name)),
);

const folders = computed(() => {
  const list = [...wardrobe.value.folders];
  return wardrobe.value.sort === "alpha"
    ? list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    : list;
});
const folderChoices = computed(() =>
  folders.value.map(({ id, name, color }) => ({ id, name, color })),
);
const folderById = (id: string) => wardrobe.value.folders.find((folder) => folder.id === id);
const folderOf = (name: string) => wardrobeFolderFor(wardrobe.value, name);
const folderIdFor = (name: string) => folderOf(name)?.id ?? "";
const favouriteCount = computed(() => [...favourites.value].length);
const unfiledCount = computed(
  () => [...favourites.value].filter((name) => !wardrobeFolderFor(wardrobe.value, name)).length,
);
const folderCount = (folder: WardrobeFolder) =>
  folder.characters.filter((name) => favourites.value.has(name)).length;

const wardrobeTiles = computed(() => {
  const base = allChoices.value.filter((t) => matches(t.name));
  if (selected.value === "all") return base;
  if (selected.value === "favorites") return base.filter((t) => t.favourite);
  if (selected.value === "unfiled") {
    return base.filter((t) => t.favourite && !wardrobeFolderFor(wardrobe.value, t.name));
  }
  const filed = new Set(folderById(selected.value)?.characters ?? []);
  // A folder belongs to the favourite wardrobe: unstarring hides its card but
  // keeps the filing, so starring it again brings it back here.
  return base.filter((t) => t.favourite && filed.has(t.name.trim().toLowerCase()));
});

const visibleTiles = computed(() => (view.value === "roster" ? rosterTiles.value : wardrobeTiles.value));
const displayTiles = computed(() => visibleTiles.value.slice(0, rendered.value));
const selectionLabel = computed(() => {
  if (selected.value === "all") return "All characters";
  if (selected.value === "favorites") return "Favourites";
  if (selected.value === "unfiled") return "Unfiled";
  return folderById(selected.value)?.name ?? "Wardrobe";
});
const emptyText = computed(() => {
  if (!state.characters.length) return "Waiting for the character list?";
  if (view.value === "wardrobe") {
    if (selected.value === "favorites" && !favouriteCount.value) return "Star a character to start your wardrobe.";
    if (selected.value === "unfiled" && !unfiledCount.value) return "Every favourite is filed away.";
    return "No characters here yet.";
  }
  if (favouritesOnly.value && !favouriteCount.value) return "No favourites yet ? press a star on a character.";
  return "No characters match.";
});

const canClose = computed(() => state.self.charId >= 0);

function pick(id: number) {
  pickCharacter(id);
}

function spectate() {
  pickCharacter(-1);
  charSelectOpen.value = false;
}

function close() {
  if (canClose.value) charSelectOpen.value = false;
}

function openWardrobe() {
  view.value = "wardrobe";
  selected.value = "favorites";
  query.value = "";
  wardrobeNotice.value = "";
  void nextTick(() => {
    renderRestSoon(0);
    search.value?.focus();
  });
}

function backToRoster() {
  view.value = "roster";
  query.value = "";
  void nextTick(() => search.value?.focus());
}

function moveTo(name: string, folderId: string) {
  const key = name.trim().toLowerCase();
  ensureFavourite(name);
  const nextFolders = wardrobe.value.folders.map((folder) => ({
    ...folder,
    characters: folder.characters.filter((entry) => entry !== key),
  }));
  if (folderId) {
    const target = nextFolders.find((folder) => folder.id === folderId);
    target?.characters.push(key);
  }
  persistWardrobe({ ...wardrobe.value, folders: nextFolders });
}

function startDrag(name: string) {
  dragName.value = name || null;
  if (!name) endDrag();
}

function endDrag() {
  dragName.value = null;
  dragOver.value = null;
}

function allowDrop(folderId: string, event: DragEvent) {
  if (!dragName.value) return;
  event.preventDefault();
  dragOver.value = folderId;
}

function dropOn(folderId: string, event: DragEvent) {
  event.preventDefault();
  if (dragName.value) moveTo(dragName.value, folderId);
  endDrag();
}

function addFolder() {
  const base = newFolderName.value.trim() || "New folder";
  let name = base;
  let n = 2;
  const used = new Set(wardrobe.value.folders.map((folder) => folder.name.toLowerCase()));
  while (used.has(name.toLowerCase())) name = `${base} ${n++}`;
  const folder: WardrobeFolder = {
    id: newFolderId(),
    name: name.slice(0, 60),
    color: newFolderColor.value,
    characters: [],
  };
  persistWardrobe({ ...wardrobe.value, folders: [...wardrobe.value.folders, folder] });
  selected.value = folder.id;
  newFolderName.value = "";
  newFolderColor.value = FOLDER_COLORS[(wardrobe.value.folders.length + 1) % FOLDER_COLORS.length];
}

function startRename(folder: WardrobeFolder) {
  renamingId.value = folder.id;
  renameValue.value = folder.name;
}

function cancelRename() {
  renamingId.value = null;
  renameValue.value = "";
}

function commitRename() {
  const id = renamingId.value;
  if (!id) return;
  const folder = folderById(id);
  const name = renameValue.value.trim().slice(0, 60);
  if (folder && name && name.toLowerCase() !== folder.name.toLowerCase()) {
    if (wardrobe.value.folders.some((entry) => entry.id !== id && entry.name.toLowerCase() === name.toLowerCase())) {
      notify("That folder name is already in use.", true);
      return;
    }
    persistWardrobe({
      ...wardrobe.value,
      folders: wardrobe.value.folders.map((entry) => (entry.id === id ? { ...entry, name } : entry)),
    });
  }
  cancelRename();
}

function deleteFolder(folder: WardrobeFolder) {
  if (!window.confirm(`Delete the folder "${folder.name}"? Its characters become unfiled.`)) return;
  persistWardrobe({
    ...wardrobe.value,
    folders: wardrobe.value.folders.filter((entry) => entry.id !== folder.id),
  });
  if (selected.value === folder.id) selected.value = "favorites";
  notify(`Deleted ${folder.name}.`);
}

function setFolderColor(folder: WardrobeFolder, event: Event) {
  const color = (event.target as HTMLInputElement).value;
  persistWardrobe({
    ...wardrobe.value,
    folders: wardrobe.value.folders.map((entry) => (entry.id === folder.id ? { ...entry, color } : entry)),
  });
}

function toggleSort() {
  persistWardrobe({ ...wardrobe.value, sort: wardrobe.value.sort === "alpha" ? "custom" : "alpha" });
}

function chooseWardrobeFile() {
  wardrobeInput.value?.click();
}

async function importWardrobeFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (file.size > 128 * 1024) {
    notify("That wardrobe file is too large.", true);
    return;
  }
  try {
    const imported = parseWardrobeText(await file.text());
    const merged = new Set([...favourites.value, ...imported.favourites]);
    saveFavourites(merged);
    if (imported.wardrobe.folders.length) persistWardrobe(imported.wardrobe);
    selected.value = imported.wardrobe.folders.length ? "favorites" : "unfiled";
    notify(imported.wardrobe.folders.length ? "Wardrobe imported." : "Favourite list imported.");
  } catch (error) {
    notify(error instanceof Error ? error.message : "Could not import that wardrobe.", true);
  }
}

function exportWardrobe() {
  const timestamp = new Date().toISOString().replace(/[T:.]/g, "-").slice(0, 19);
  downloadFile(wardrobeFileText(wardrobe.value), `lemmyao-wardrobe-${timestamp}.json`, "application/json;charset=utf-8");
  notify("Wardrobe exported.");
}
</script>

<template>
  <div v-if="charSelectOpen" class="overlay" @keydown.esc="close">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Choose your character">
      <div class="toolbar">
        <input
          ref="search"
          v-model="query"
          class="input search"
          type="search"
          placeholder="Search characters?"
          aria-label="Search characters"
          autocomplete="off"
        />
        <button
          v-if="view === 'roster'"
          class="btn fav-filter"
          :class="{ 'btn-primary': favouritesOnly }"
          :aria-pressed="favouritesOnly"
          data-favourites-only
          title="Show only favourite characters"
          @click="favouritesOnly = !favouritesOnly"
        >
          <span aria-hidden="true">?</span> Favourites
        </button>
        <button class="btn" @click="sendOOC('/randomchar')">Random</button>
        <button v-if="view === 'roster'" class="btn" data-wardrobe-open @click="openWardrobe">Wardrobe</button>
        <button v-else class="btn" data-wardrobe-back @click="backToRoster">Characters</button>
        <button
          class="icon-btn dismiss"
          :aria-label="canClose ? 'Close' : 'Spectate'"
          :title="canClose ? 'Close' : 'Spectate'"
          @click="canClose ? close() : spectate()"
        >
          ?
        </button>
      </div>

      <template v-if="view === 'roster'">
        <p v-if="!displayTiles.length" class="empty">{{ emptyText }}</p>
        <ul class="grid" role="listbox" aria-label="Characters">
          <CharacterTile
            v-for="t in displayTiles"
            :id="t.id"
            :key="t.id"
            :name="t.name"
            :taken="t.taken"
            :current="t.current"
            :favourite="t.favourite"
            @pick="pick"
            @toggle-favourite="toggleFavourite"
          />
        </ul>
      </template>

      <div v-else class="wardrobe-body" data-wardrobe>
        <aside class="folders" aria-label="Wardrobe folders">
          <div class="pseudo-folders">
            <button
              class="folder-row"
              :class="{ active: selected === 'all' }"
              @click="selected = 'all'"
            >
              <span class="folder-glyph" aria-hidden="true">?</span>
              <span class="folder-name">All characters</span>
              <span class="count">{{ allChoices.length }}</span>
            </button>
            <button
              class="folder-row"
              :class="{ active: selected === 'favorites' }"
              @click="selected = 'favorites'"
            >
              <span class="folder-glyph star-glyph" aria-hidden="true">?</span>
              <span class="folder-name">Favourites</span>
              <span class="count">{{ favouriteCount }}</span>
            </button>
            <button
              class="folder-row"
              :class="{ active: selected === 'unfiled', 'drag-over': dragOver === 'unfiled' }"
              @click="selected = 'unfiled'"
              @dragover="allowDrop('unfiled', $event)"
              @dragleave="dragOver = null"
              @drop="dropOn('', $event)"
            >
              <span class="folder-glyph" aria-hidden="true">?</span>
              <span class="folder-name">Unfiled</span>
              <span class="count">{{ unfiledCount }}</span>
            </button>
          </div>

          <div class="folder-heading">
            <span>Folders</span>
            <button class="sort-btn" data-sort-folders :aria-pressed="wardrobe.sort === 'alpha'" @click="toggleSort">
              {{ wardrobe.sort === "alpha" ? "A?Z" : "Custom" }}
            </button>
          </div>

          <div class="folder-list">
            <div
              v-for="folder in folders"
              :key="folder.id"
              class="folder-item"
              :data-folder-id="folder.id"
              :class="{ 'drag-over': dragOver === folder.id }"
              @dragover="allowDrop(folder.id, $event)"
              @dragleave="dragOver = null"
              @drop="dropOn(folder.id, $event)"
            >
              <button
                class="folder-row"
                :class="{ active: selected === folder.id }"
                :style="{ '--folder-color': folder.color }"
                @click="selected = folder.id"
              >
                <span class="folder-dot" aria-hidden="true"></span>
                <span class="folder-name">{{ folder.name }}</span>
                <span class="count">{{ folderCount(folder) }}</span>
              </button>
              <div v-if="renamingId === folder.id" class="rename-row">
                <input
                  v-model="renameValue"
                  class="input"
                  maxlength="60"
                  :aria-label="`Rename ${folder.name}`"
                  @click.stop
                  @keydown.enter.prevent="commitRename"
                  @keydown.esc="cancelRename"
                  @blur="commitRename"
                />
              </div>
              <div class="folder-actions">
                <input
                  class="folder-color"
                  type="color"
                  :value="folder.color"
                  :aria-label="`Color for ${folder.name}`"
                  @click.stop
                  @input="setFolderColor(folder, $event)"
                />
                <button class="mini-btn" :aria-label="`Rename ${folder.name}`" title="Rename" @click.stop="startRename(folder)">?</button>
                <button class="mini-btn danger-text" :aria-label="`Delete ${folder.name}`" title="Delete" @click.stop="deleteFolder(folder)">?</button>
              </div>
            </div>
          </div>

          <form class="new-folder" @submit.prevent="addFolder">
            <input v-model="newFolderName" class="input" placeholder="New folder" aria-label="New folder name" maxlength="60" />
            <input v-model="newFolderColor" class="folder-color" type="color" aria-label="New folder color" />
            <button class="btn" type="submit" data-add-folder :disabled="!newFolderName.trim()">Add</button>
          </form>

          <div class="wardrobe-tools">
            <button class="btn" type="button" data-import-wardrobe @click="chooseWardrobeFile">Import</button>
            <button class="btn" type="button" data-export-wardrobe @click="exportWardrobe">Export</button>
            <input
              ref="wardrobeInput"
              type="file"
              accept="application/json,.json"
              hidden
              aria-label="Import wardrobe JSON"
              @change="importWardrobeFile"
            />
          </div>
        </aside>

        <section class="wardrobe-main">
          <div class="wardrobe-head">
            <strong>{{ selectionLabel }}</strong>
            <span>{{ visibleTiles.length }}</span>
          </div>
          <p v-if="wardrobeNotice" :class="wardrobeError ? 'danger-text' : 'muted'" class="wardrobe-notice" role="status">
            {{ wardrobeNotice }}
          </p>
          <p v-if="!displayTiles.length" class="empty">{{ emptyText }}</p>
          <ul class="grid wardrobe-grid" role="listbox" :aria-label="`${selectionLabel} characters`">
            <CharacterTile
              v-for="t in displayTiles"
              :id="t.id"
              :key="t.id"
              :name="t.name"
              :taken="t.taken"
              :current="t.current"
              :favourite="t.favourite"
              wardrobe
              :folders="folderChoices"
              :folder-id="folderIdFor(t.name)"
              @pick="pick"
              @toggle-favourite="toggleFavourite"
              @move="moveTo"
              @drag="startDrag"
            />
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: grid;
  place-items: center;
  padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
  background: rgb(0 0 0 / 0.55);
  backdrop-filter: blur(4px);
}

.sheet {
  display: flex;
  flex-direction: column;
  width: min(1040px, 100%);
  max-height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  box-shadow: var(--shadow);
}

.toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.search {
  flex: 1 1 240px;
  min-width: 150px;
  width: auto;
}

.fav-filter {
  flex: none;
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

.empty {
  margin: 24px 16px;
  color: var(--text-muted);
  text-align: center;
}

.grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(auto-fill, minmax(80px, 1fr));
  align-items: start;
  gap: 2px;
  min-height: 0;
  margin: 0;
  padding: 12px 16px 16px;
  overflow-y: auto;
  list-style: none;
}

/* --- Wardrobe ------------------------------------------------------------ */

.wardrobe-body {
  display: grid;
  flex: 1;
  grid-template-columns: 250px minmax(0, 1fr);
  min-height: 0;
}

.folders {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 10px;
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--surface) 55%, transparent);
}

.pseudo-folders {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.folder-heading,
.wardrobe-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.folder-heading {
  padding: 6px 4px 0;
}

.sort-btn {
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-muted);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.sort-btn:hover {
  color: var(--text);
}

.folder-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.folder-item {
  position: relative;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
}

.folder-item:hover,
.folder-item:focus-within {
  border-color: var(--border);
}

.folder-item.drag-over {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.folder-row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 36px;
  padding: 5px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pseudo-folders > .folder-row {
  border: 1px solid transparent;
}

.folder-row:hover {
  background: var(--surface-hover);
}

.folder-row.active {
  border-color: color-mix(in srgb, var(--folder-color, var(--accent)) 55%, var(--border));
  background: color-mix(in srgb, var(--folder-color, var(--accent)) 17%, transparent);
}

.folder-glyph,
.folder-dot {
  flex: none;
  width: 18px;
  color: var(--text-muted);
  text-align: center;
}

.folder-dot {
  height: 18px;
  border-radius: 50%;
  background: var(--folder-color, var(--accent));
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.22);
}

.star-glyph {
  color: var(--warn);
}

.folder-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.count {
  flex: none;
  min-width: 18px;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.folder-item .folder-row {
  padding-right: 88px;
}

.folder-actions {
  position: absolute;
  top: 0;
  right: 2px;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 36px;
  padding: 4px 2px;
  background: linear-gradient(90deg, transparent, var(--surface) 28%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease-out;
}

.folder-item:hover .folder-actions,
.folder-item:focus-within .folder-actions {
  opacity: 1;
  pointer-events: auto;
}

.folder-color {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  cursor: pointer;
}

.mini-btn {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
}

.mini-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.rename-row {
  padding: 0 6px 6px;
}

.new-folder {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 5px;
  align-items: center;
  padding-top: 4px;
}

.new-folder .input {
  min-width: 0;
}

.new-folder .btn {
  min-height: 32px;
  padding: 0 9px;
}

.wardrobe-tools {
  display: flex;
  gap: 5px;
  padding-top: 2px;
}

.wardrobe-tools .btn {
  flex: 1;
  min-height: 32px;
  padding: 0 8px;
  font-size: 12px;
}

.wardrobe-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.wardrobe-head {
  flex: none;
  padding: 10px 14px 8px;
}

.wardrobe-head strong {
  color: var(--text);
  font-size: 13px;
  letter-spacing: 0;
  text-transform: none;
}

.wardrobe-notice {
  flex: none;
  margin: 0 16px 4px;
  font-size: 12px;
}

.wardrobe-grid {
  padding-top: 4px;
}

@media (pointer: coarse) {
  .folder-row {
    min-height: 44px;
  }

  .mini-btn,
  .folder-color {
    width: 36px;
    height: 36px;
  }

  .sort-btn {
    min-height: 32px;
    padding: 2px 10px;
  }

  .new-folder .btn,
  .wardrobe-tools .btn {
    min-height: 44px;
  }
}

@media (max-width: 720px) {
  .overlay {
    align-items: stretch;
    padding: 0;
  }

  .sheet {
    width: 100%;
    max-height: 100dvh;
    height: 100dvh;
    border-radius: 0;
  }

  .toolbar {
    gap: 6px;
    padding: max(8px, env(safe-area-inset-top)) 10px 8px;
  }

  .search {
    flex-basis: 100%;
  }

  .toolbar .btn {
    min-height: 36px;
    padding: 0 9px;
    font-size: 12px;
  }

  .wardrobe-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .folders {
    gap: 6px;
    max-height: 44%;
    padding: 8px 10px;
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }

  .pseudo-folders,
  .folder-list {
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 2px;
    scrollbar-width: thin;
  }

  .pseudo-folders .folder-row,
  .folder-item {
    flex: 0 0 auto;
  }

  .folder-row {
    width: auto;
    min-height: 40px;
    padding-right: 10px;
    white-space: nowrap;
  }

  .folder-item {
    min-width: 165px;
  }

  .folder-item .folder-row {
    padding-right: 10px;
  }

  .folder-actions {
    position: static;
    height: auto;
    padding: 0 6px 5px;
    background: none;
    opacity: 1;
    pointer-events: auto;
  }

  .new-folder {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }

  .wardrobe-tools .btn {
    min-height: 36px;
  }

  .wardrobe-grid {
    grid-template-columns: repeat(auto-fill, minmax(70px, 1fr));
    padding: 4px 10px 12px;
  }
}
</style>
