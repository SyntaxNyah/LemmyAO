<script setup lang="ts">
import { computed, watch } from "vue";
import { state } from "../../core/state";
import { changeAreaByName } from "../../core/commands";
import { settings, setSetting } from "../../core/settings";
import {
  buildAreaTree,
  isHubEntry,
  type AreaHub,
  type AreaLeaf,
  type AreaNode,
} from "../../core/areaTree";
import { collapsedPeople, expandedHubs } from "./areaUiState";
import AreaPeople from "./AreaPeople.vue";

const favourites = computed(() => new Set(settings.favouriteAreas));
const isFavourite = (name: string) => favourites.value.has(name.toLowerCase());

function toggleFavourite(name: string) {
  const key = name.toLowerCase();
  const next = new Set(favourites.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  setSetting("favouriteAreas", [...next]);
}

const tree = computed<AreaNode[]>(() =>
  buildAreaTree({
    master: state.masterAreas,
    view: state.areaView,
    current: state.areas,
    players: Object.values(state.players),
    learned: state.learnedHubRooms,
    exactHubs: state.topologyReady ? state.learnedHubRooms : undefined,
  }),
);

const nodeFavourite = (node: AreaNode) =>
  node.kind === "hub"
    ? node.rooms.some((room) => isFavourite(room.area.name))
    : isFavourite(node.area.name);

/** Favorites first at the top level; hub children keep their server order. */
const rows = computed(() =>
  tree.value
    .map((node, index) => ({ node, index, favourite: nodeFavourite(node) }))
    .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.index - b.index)
    .map((row) => row.node),
);

const isExpanded = (hub: AreaHub) => expandedHubs.value.has(hub.hub.id);
const requestedRooms = new Set<number>();
// Hubs auto-opened because we are standing in them. Kept separate so manually
// collapsing the current hub is not undone by the next roster update.
const autoExpanded = new Set<number>();
// User lists default to open; a busy area can be collapsed with one tap.
const isPeopleOpen = (leaf: AreaLeaf) =>
  leaf.players.length > 0 && !collapsedPeople.value.has(leaf.key);
function togglePeople(leaf: AreaLeaf) {
  const next = new Set(collapsedPeople.value);
  if (next.has(leaf.key)) next.delete(leaf.key);
  else next.add(leaf.key);
  collapsedPeople.value = next;
}

function requestHubRooms(hub: AreaHub) {
  if (state.pendingHubExpand !== null || requestedRooms.has(hub.hub.id)) return;
  requestedRooms.add(hub.hub.id);
  state.pendingHubExpand = hub.hub.id;
  changeAreaByName(hub.hub.entry);
  // Never leave the tree stuck on "Loading rooms…" if the server ignores it.
  setTimeout(() => {
    if (state.pendingHubExpand === hub.hub.id) state.pendingHubExpand = null;
    requestedRooms.delete(hub.hub.id);
  }, 3000);
}

function toggleHub(hub: AreaHub) {
  const next = new Set(expandedHubs.value);
  if (next.has(hub.hub.id)) {
    next.delete(hub.hub.id);
  } else {
    next.add(hub.hub.id);
    if (!hub.rooms.length) requestHubRooms(hub);
  }
  expandedHubs.value = next;
}

/** Auto-open the hub we are standing in (and fetch its rooms if ambiguous). */
const selfHubIds = computed(() => {
  const ids: number[] = [];
  for (const node of tree.value) {
    if (node.kind === "hub" && node.indexes.includes(state.self.areaId)) ids.push(node.hub.id);
  }
  return ids;
});
watch(
  selfHubIds,
  (ids) => {
    for (const id of [...autoExpanded]) if (!ids.includes(id)) autoExpanded.delete(id);
    if (!ids.length) return;
    const next = new Set(expandedHubs.value);
    const newlyAutoExpanded: number[] = [];
    for (const id of ids) {
      if (autoExpanded.has(id)) continue;
      autoExpanded.add(id);
      next.add(id);
      newlyAutoExpanded.push(id);
    }
    expandedHubs.value = next;
    for (const node of tree.value) {
      if (
        node.kind === "hub" &&
        newlyAutoExpanded.includes(node.hub.id) &&
        !node.rooms.length
      ) {
        requestHubRooms(node);
      }
    }
  },
  { immediate: true },
);

// A new session starts with fresh hub ids; do not carry expansion/request
// markers across a reconnect.
watch(
  () => state.connection.status,
  (status) => {
    requestedRooms.clear();
    autoExpanded.clear();
    if (status !== "joined") {
      expandedHubs.value = new Set();
      collapsedPeople.value = new Set();
    }
  },
);

/** Hubs disable ARUP, so their status/CM/lock columns are not live. */
const hubMode = computed(
  () => state.areaView.some(isHubEntry) || state.masterAreas.length > state.areas.length,
);
const here = (node: AreaLeaf) => node.index === state.self.areaId;
const hubHere = (hub: AreaHub) => hub.indexes.includes(state.self.areaId);

const STATUS: Record<string, { label: string; tone: string }> = {
  IDLE: { label: "Idle", tone: "idle" },
  "LOOKING-FOR-PLAYERS": { label: "Looking for players", tone: "ok" },
  CASING: { label: "Casing", tone: "warn" },
  RECESS: { label: "Recess", tone: "info" },
  RP: { label: "Roleplay", tone: "info" },
  GAMING: { label: "Gaming", tone: "info" },
};

const status = (raw: string) => STATUS[raw.toUpperCase()] ?? { label: raw || "Unknown", tone: "idle" };
const locked = (lock: string) => lock.toUpperCase() !== "FREE" && lock !== "";
const lockLabel = (lock: string) => (lock.toUpperCase() === "SPECTATABLE" ? "Spectatable" : "Locked");
</script>

<template>
  <div class="areas">
    <p v-if="!tree.length" class="empty">No areas yet.</p>
    <ul v-else class="tree" role="tree" aria-label="Areas">
      <li v-for="node in rows" :key="node.key" class="node" role="none">
        <template v-if="node.kind === 'area'">
          <div class="row" :class="{ current: here(node) }">
            <div class="area-wrap">
              <button
                class="area has-star"
                :class="{ 'has-people': node.players.length }"
                role="treeitem"
                :aria-selected="here(node)"
                :aria-current="here(node) ? 'location' : undefined"
                @click="!here(node) && changeAreaByName(node.area.name)"
              >
                <span class="top">
                  <span class="name">{{ node.area.name }}</span>
                </span>
                <span v-if="!hubMode" class="meta">
                  <span class="status" :class="status(node.area.status).tone">
                    {{ status(node.area.status).label }}
                  </span>
                  <span
                    v-if="node.area.caseManager && node.area.caseManager.toUpperCase() !== 'FREE'"
                    class="cm"
                  >
                    CM: {{ node.area.caseManager }}
                  </span>
                  <span v-if="locked(node.area.lock)" class="lock">{{ lockLabel(node.area.lock) }}</span>
                </span>
                <span v-if="here(node)" class="here">You are here</span>
              </button>
              <button
                class="star"
                :class="{ on: isFavourite(node.area.name) }"
                :aria-pressed="isFavourite(node.area.name)"
                :aria-label="
                  isFavourite(node.area.name)
                    ? `Remove ${node.area.name} from favorites`
                    : `Add ${node.area.name} to favorites`
                "
                @click="toggleFavourite(node.area.name)"
              >
                ★
              </button>
              <button
                v-if="node.players.length"
                class="people-chip"
                :aria-expanded="isPeopleOpen(node)"
                :aria-label="isPeopleOpen(node) ? 'Hide players' : 'Show players'"
                :title="isPeopleOpen(node) ? 'Hide players' : 'Show players'"
                @click="togglePeople(node)"
              >
                <span class="players">👥 {{ node.players.length }}</span>
                <span class="chip-chevron" aria-hidden="true">{{ isPeopleOpen(node) ? "▾" : "▸" }}</span>
              </button>
            </div>
          </div>
          <AreaPeople v-if="isPeopleOpen(node)" :players="node.players" />
        </template>

        <template v-else>
          <div class="row hub-row" :class="{ current: hubHere(node) }">
            <button
              class="area hub"
              role="treeitem"
              :aria-expanded="isExpanded(node)"
              @click="toggleHub(node)"
            >
              <span class="top">
                <span class="chevron" aria-hidden="true">{{ isExpanded(node) ? "▾" : "▸" }}</span>
                <span class="globe" aria-hidden="true">🌍</span>
                <span class="name">{{ node.hub.name }}</span>
                <span
                  class="players"
                  :title="node.rooms.length ? `${node.players.length} players` : 'Rooms not loaded'"
                >
                  👥 {{ node.rooms.length ? node.players.length : "—" }}
                </span>
              </span>
              <span class="meta">
                <span class="hub-badge">Hub</span>
                <span v-if="node.rooms.length">{{ node.rooms.length }} rooms</span>
                <span v-else-if="state.pendingHubExpand === node.hub.id">Loading rooms…</span>
                <span v-else>Tap to load rooms</span>
                <span v-if="hubHere(node)" class="here">You are here</span>
              </span>
            </button>
          </div>

          <ul
            v-if="isExpanded(node)"
            class="rooms"
            role="group"
            :aria-label="`${node.hub.name} rooms`"
          >
            <li v-for="room in node.rooms" :key="room.key" class="node" role="none">
              <div class="row" :class="{ current: here(room) }">
                <div class="area-wrap">
                  <button
                    class="area has-star"
                    :class="{ 'has-people': room.players.length }"
                    role="treeitem"
                    :aria-selected="here(room)"
                    :aria-current="here(room) ? 'location' : undefined"
                    @click="!here(room) && changeAreaByName(room.area.name)"
                  >
                    <span class="top">
                      <span class="name">{{ room.area.name }}</span>
                    </span>
                    <span v-if="here(room)" class="here">You are here</span>
                  </button>
                  <button
                    class="star"
                    :class="{ on: isFavourite(room.area.name) }"
                    :aria-pressed="isFavourite(room.area.name)"
                    :aria-label="
                      isFavourite(room.area.name)
                        ? `Remove ${room.area.name} from favorites`
                        : `Add ${room.area.name} to favorites`
                    "
                    @click="toggleFavourite(room.area.name)"
                  >
                    ★
                  </button>
                  <button
                    v-if="room.players.length"
                    class="people-chip"
                    :aria-expanded="isPeopleOpen(room)"
                    :aria-label="isPeopleOpen(room) ? 'Hide players' : 'Show players'"
                    :title="isPeopleOpen(room) ? 'Hide players' : 'Show players'"
                    @click="togglePeople(room)"
                  >
                    <span class="players">👥 {{ room.players.length }}</span>
                    <span class="chip-chevron" aria-hidden="true">{{
                      isPeopleOpen(room) ? "▾" : "▸"
                    }}</span>
                  </button>
                </div>
              </div>
              <AreaPeople v-if="isPeopleOpen(room)" :players="room.players" />
            </li>
            <li v-if="!node.rooms.length" class="empty-rooms" role="none">
              {{
                state.pendingHubExpand === node.hub.id
                  ? "Loading rooms…"
                  : "Rooms unavailable right now. Tap the hub to retry."
              }}
            </li>
          </ul>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.areas {
  padding: 8px;
}

.empty {
  margin: 24px 8px;
  color: var(--text-muted);
  text-align: center;
}

ul {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tree {
  gap: 6px;
}

.node {
  min-width: 0;
}

.row {
  display: flex;
  align-items: stretch;
  gap: 4px;
  min-width: 0;
}

.area-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
}

.star {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--border);
  font-size: 16px;
  cursor: pointer;
  touch-action: manipulation;
}

.star:hover {
  color: var(--text-muted);
}

.star.on {
  color: var(--warn);
}

.area.has-star {
  padding-left: 44px;
}

.area {
  flex: 1;
  min-width: 0;
  min-height: 48px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}

.area:hover {
  background: var(--surface-hover);
}

.area:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.area[aria-selected="true"] {
  border-color: var(--accent);
  box-shadow: inset 3px 0 var(--accent);
  cursor: default;
}

.area.has-people {
  padding-right: 74px;
}

.hub {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
}

.hub-row.current .area {
  border-color: var(--accent);
}

.top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.chevron {
  flex: none;
  width: 1em;
  color: var(--accent);
  font-weight: 700;
}

.globe {
  flex: none;
  font-size: 15px;
}

.name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.players {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: var(--text-muted);
  font-size: 12px;
}

.hub-badge {
  padding: 0 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
  font-weight: 600;
}

.status {
  padding: 0 8px;
  border-radius: 999px;
  background: var(--surface-2);
  font-weight: 600;
}

.status.ok {
  background: color-mix(in srgb, var(--ok) 18%, transparent);
  color: var(--ok);
}

.status.warn {
  background: color-mix(in srgb, var(--warn) 18%, transparent);
  color: var(--warn);
}

.status.info {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
}

.lock {
  color: var(--danger);
  font-weight: 600;
}

.here {
  color: var(--accent);
  font-weight: 600;
}

.meta .here {
  margin-left: auto;
}

.people-chip {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  touch-action: manipulation;
}

.people-chip:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.people-chip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.people-chip .players {
  font-size: inherit;
}

.chip-chevron {
  font-size: 10px;
}

.rooms {
  margin-left: 22px;
  padding-left: 10px;
  border-left: 1px solid var(--border);
}

.empty-rooms {
  padding: 6px 8px;
  color: var(--text-muted);
  font-size: 12px;
}

@media (max-width: 700px), (pointer: coarse) {
  .areas {
    padding: 6px;
  }

  .star {
    top: 4px;
    left: 4px;
    width: 44px;
    height: 44px;
  }

  .area {
    padding: 12px;
  }

  .area.has-star {
    padding-left: 54px;
  }

  .rooms {
    margin-left: 12px;
    padding-left: 8px;
  }

  .players {
    font-size: 12px;
  }

  .area.has-people {
    padding-right: 74px;
  }

  .people-chip {
    top: 6px;
    right: 6px;
    min-height: 36px;
  }
}
</style>
