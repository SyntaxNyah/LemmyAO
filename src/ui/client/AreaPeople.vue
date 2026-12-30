<script setup lang="ts">
import { computed, ref } from "vue";
import { state, type Player } from "../../core/state";
import { removePlayer } from "../../core/commands";
import PlayerMenu from "./PlayerMenu.vue";
import { displayIpid, displayName } from "./playerDisplay";

const props = defineProps<{ players: Player[] }>();

const sorted = computed(() => [...props.players].sort((a, b) => a.id - b.id));
const oocName = (p: Player) => (p.name && p.name !== displayName(p) ? p.name : "");

const moderating = ref<{ id: number; ban: boolean } | null>(null);
const reason = ref("");
const minutes = ref(60);

function openModeration(id: number, ban: boolean) {
  moderating.value = { id, ban };
  reason.value = "";
}

function confirmModeration() {
  const m = moderating.value;
  if (!m) return;
  removePlayer(m.id, reason.value.trim(), m.ban ? Math.max(1, minutes.value) : 0);
  moderating.value = null;
}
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
          :title="p.ipid ? `IPID: ${p.ipid}` : 'IPID available to moderators'"
        >
          IPID {{ displayIpid(p.ipid) }}
        </span>
      </span>
      <PlayerMenu
        v-if="p.id !== state.server.playerId"
        :player="p"
        @kick="openModeration(p.id, false)"
        @ban="openModeration(p.id, true)"
      />

      <form
        v-if="moderating?.id === p.id"
        class="moderate"
        @submit.prevent="confirmModeration"
      >
        <input
          v-model="reason"
          class="input"
          :placeholder="moderating?.ban ? 'Ban reason' : 'Kick reason'"
          required
        />
        <label v-if="moderating?.ban" class="minutes">
          <input
            v-model.number="minutes"
            class="input"
            type="number"
            min="1"
            aria-label="Ban length in minutes"
          />
          min
        </label>
        <button class="act danger" type="submit">{{ moderating?.ban ? "Ban" : "Kick" }}</button>
        <button class="act" type="button" @click="moderating = null">Cancel</button>
      </form>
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
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 4px 8px;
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

.act {
  min-height: 30px;
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
}

.act:hover {
  background: var(--surface-hover);
}

.act.danger {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  color: var(--danger);
}

.who {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 2px 6px;
  min-width: 0;
  text-align: right;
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
  justify-content: flex-end;
  text-align: right;
  font-size: inherit;
  font-variant-numeric: tabular-nums;
}

.uid,
.ipid {
  min-width: 0;
  font-size: inherit;
  overflow-wrap: anywhere;
  user-select: text;
}

.ipid {
  max-width: 14ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.moderate {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.moderate > .input {
  flex: 1 1 140px;
  font-size: 16px;
}

.minutes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-muted);
}

.minutes .input {
  width: 70px;
  font-size: 16px;
}

@media (max-width: 700px), (pointer: coarse) {
  .person {
    grid-template-columns: 1fr;
    gap: 4px;
    padding: 5px 6px 5px 10px;
    font-size: 13px;
  }

  .person-actions {
    justify-content: flex-end;
  }

  .who {
    justify-content: flex-end;
    width: 100%;
  }

  .person-ids {
    width: 100%;
    justify-content: flex-end;
    gap: 2px 10px;
  }

  .act {
    min-height: 44px;
  }
}
</style>
