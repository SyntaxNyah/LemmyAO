<script setup lang="ts">
import { computed } from "vue";
import { state, type Player } from "../../core/state";

const props = defineProps<{ players: Player[] }>();

const sorted = computed(() => [...props.players].sort((a, b) => a.id - b.id));
const displayName = (p: Player) => {
  const custom = state.spokenShownames[p.charId] ?? p.showName;
  return custom || p.charName || p.name || `Player ${p.id}`;
};
const oocName = (p: Player) => (p.name && p.name !== displayName(p) ? p.name : "");
</script>

<template>
  <ul v-if="sorted.length" class="people" aria-label="Players in this area">
    <li
      v-for="p in sorted"
      :key="p.id"
      class="person"
      :class="{ me: p.id === state.server.playerId }"
    >
      <span class="who">
        <span class="person-name">{{ displayName(p) }}</span>
        <span v-if="oocName(p)" class="person-ooc" :title="`OOC: ${oocName(p)}`">[{{ oocName(p) }}]</span>
      </span>
      <span class="person-ids">
        <span class="uid" title="Player UID">UID {{ p.id }}</span>
        <span
          v-if="state.self.moderator"
          class="ipid"
          :title="p.ipid || 'IPID available to moderators'"
        >
          IPID {{ p.ipid || "—" }}
        </span>
      </span>
    </li>
  </ul>
</template>

<style scoped>
.people {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 2px 0 6px;
  list-style: none;
}

.person {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  min-width: 0;
  padding: 4px 8px 4px 12px;
  border-left: 2px solid transparent;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.35;
}

.person.me {
  border-left-color: var(--accent);
}

.who {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px 6px;
  min-width: 0;
}

.person-name {
  color: var(--text);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.person-ooc {
  overflow-wrap: anywhere;
}

.person-ids {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  min-width: 0;
  margin-left: auto;
  justify-content: flex-end;
  text-align: right;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.uid {
  min-width: 0;
  font-size: 11px;
  overflow-wrap: anywhere;
  user-select: text;
}

.ipid {
  min-width: 0;
  font-size: 10px;
  opacity: 0.9;
  overflow-wrap: anywhere;
  user-select: text;
}

@media (max-width: 700px), (pointer: coarse) {
  .person {
    padding: 5px 6px 5px 10px;
    font-size: 13px;
  }

  .person-ids {
    width: 100%;
    gap: 2px 10px;
  }
}
</style>
