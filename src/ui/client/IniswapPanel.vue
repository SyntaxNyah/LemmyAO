<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { state } from "../../core/state";
import { applyIniswap, characterFolder, clearIniswap, type IniswapOutcome } from "../../core/character";
import { fetchIniswapList } from "../../core/iniswap";
import AssetImage from "./AssetImage.vue";

const typed = ref("");
const query = ref("");
const entries = ref<string[]>([]);
const loading = ref(false);
const status = ref("");
let fetchSeq = 0;

const spectating = computed(() => state.self.charId < 0);
const rosterName = computed(() => state.characters[state.self.charId]?.name ?? "");
const active = computed(() => state.self.iniswap);

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? entries.value.filter((name) => name.toLowerCase().includes(q)) : entries.value;
});

const isActive = (name: string) => !!active.value && name.toLowerCase() === active.value.toLowerCase();

const initials = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");

function outcomeMessage(outcome: IniswapOutcome, name: string) {
  switch (outcome) {
    case "applied":
      return `Iniswapped as ${name}.`;
    case "missing":
      return `Iniswapped as ${name}, but no char.ini was found on the asset host.`;
    case "failed":
      return `Couldn't load ${name}'s char.ini.`;
    case "spectating":
      return "Pick a character first — iniswapping replaces your current character.";
    case "empty":
      return "Type a character folder name first.";
    case "superseded":
      return "";
  }
}

async function swap(name: string) {
  const folder = name.trim();
  if (!folder) {
    status.value = outcomeMessage("empty", folder);
    return;
  }
  status.value = `Iniswapping as ${folder}…`;
  const outcome = await applyIniswap(folder);
  if (outcome === "superseded") return;
  status.value = outcomeMessage(outcome, folder);
}

function applyTyped() {
  void swap(typed.value);
}

function pick(name: string) {
  void swap(name);
}

async function revert() {
  await clearIniswap();
  status.value = rosterName.value ? `Back to ${rosterName.value}.` : "";
}

async function fetchList() {
  const seq = ++fetchSeq;
  loading.value = true;
  status.value = "Loading iniswap list…";
  try {
    const names = await fetchIniswapList();
    if (seq !== fetchSeq) return;
    entries.value = names;
    query.value = "";
    status.value = names.length ? "" : "The server's iniswap list is empty.";
  } catch (err) {
    if (seq !== fetchSeq) return;
    console.warn(`there was no iniswap.txt file on ${state.server.assetHost}`, err);
    entries.value = [];
    query.value = "";
    status.value = "This server doesn't provide an iniswap list (no iniswap.txt on the asset host).";
  } finally {
    if (seq === fetchSeq) loading.value = false;
  }
}

// Another server means another list.
watch(
  () => state.server.assetHost,
  () => {
    fetchSeq++;
    loading.value = false;
    entries.value = [];
    query.value = "";
    status.value = "";
  },
);
</script>

<template>
  <div class="iniswap">
    <section class="playing">
      <div class="playing-text">
        <span class="label">Playing as</span>
        <strong data-iniswap-current>{{ rosterName || "Nobody yet" }}</strong>
        <span v-if="active" class="swap">Iniswapped as <b>{{ active }}</b></span>
      </div>
      <button v-if="active" class="btn" type="button" data-iniswap-reset @click="revert">
        Back to {{ rosterName }}
      </button>
    </section>

    <p v-if="spectating" class="notice" data-iniswap-spectating>
      Pick a character first — iniswapping replaces your current character.
    </p>

    <section class="option">
      <h3>Type a name</h3>
      <form class="manual" @submit.prevent="applyTyped">
        <input
          v-model="typed"
          class="input"
          data-iniswap-input
          placeholder="Character folder name…"
          aria-label="Iniswap character name"
          autocomplete="off"
          :disabled="spectating"
        />
        <button class="btn btn-primary" type="submit" data-iniswap-apply :disabled="spectating || !typed.trim()">
          Swap
        </button>
      </form>
    </section>

    <section class="option">
      <h3>Server list</h3>
      <div class="fetch-row">
        <button class="btn" type="button" data-iniswap-fetch :disabled="spectating || loading" @click="fetchList">
          {{ loading ? "Loading…" : entries.length ? "Refresh iniswap list" : "Fetch iniswap list" }}
        </button>
        <input
          v-if="entries.length"
          v-model="query"
          class="input"
          type="search"
          placeholder="Search iniswap list…"
          aria-label="Search iniswap list"
          autocomplete="off"
        />
      </div>
      <p v-if="status" class="status" role="status" aria-live="polite" data-iniswap-status>{{ status }}</p>
      <ul v-if="entries.length" class="grid" data-iniswap-list role="listbox" aria-label="Iniswap list">
        <li v-for="name in filtered" :key="name">
          <button
            class="entry"
            :class="{ current: isActive(name) }"
            type="button"
            role="option"
            :aria-selected="isActive(name)"
            :data-iniswap-entry="name"
            :title="name"
            @click="pick(name)"
          >
            <span class="icon">
              <AssetImage :base="`${characterFolder(name)}char_icon`" alt="" low-priority>
                <template #fallback>
                  <span class="initials" aria-hidden="true">{{ initials(name) }}</span>
                </template>
              </AssetImage>
            </span>
            <span class="name">{{ name }}</span>
          </button>
        </li>
      </ul>
      <p v-if="entries.length && !filtered.length" class="empty">No iniswap names match.</p>
    </section>
  </div>
</template>

<style scoped>
.iniswap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 12px max(32px, env(safe-area-inset-bottom));
}

.playing {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}

.playing-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.playing strong {
  overflow-wrap: anywhere;
}

.swap {
  color: var(--accent);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.swap b {
  font-weight: 600;
}

.notice {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-muted);
}

.option {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.option h3 {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.manual,
.fetch-row {
  display: flex;
  gap: 8px;
}

.manual .input,
.fetch-row .input {
  flex: 1;
  min-width: 0;
}

.manual .btn,
.fetch-row .btn {
  flex: none;
}

.status {
  margin: 0;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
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

.entry:hover {
  border-color: var(--border);
  background: var(--surface-hover);
}

.entry.current {
  border-color: var(--accent);
}

.icon {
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

.initials {
  color: var(--text-muted);
  font-size: 20px;
  font-weight: 700;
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

.empty {
  margin: 4px 0 0;
  color: var(--text-muted);
  text-align: center;
}

@media (pointer: coarse) {
  .entry {
    min-height: var(--tap);
  }
}
</style>
