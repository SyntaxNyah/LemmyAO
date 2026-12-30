<script lang="ts">
import { ref } from "vue";

/** Only one player's action menu is open at a time, across every player list. */
const openMenu = ref<symbol | null>(null);
</script>

<script setup lang="ts">
import { computed, useId } from "vue";
import { draft, pairWith, unpair } from "../../core/commands";
import { state, type Player } from "../../core/state";
import { displayName } from "./playerDisplay";

const props = defineProps<{ player: Player }>();
const emit = defineEmits<{ kick: [id: number]; ban: [id: number] }>();

const me = Symbol("player-menu");
const panelId = useId();
const open = computed(() => openMenu.value === me);
const paired = computed(() => props.player.charId >= 0 && props.player.charId === draft.pair.charId);
// Pairing only concerns players in our area; an armed pair stays cancellable.
const canPair = computed(() => paired.value || props.player.area === state.self.areaId);
const hasActions = computed(() => canPair.value || state.self.moderator);

function toggle() {
  openMenu.value = open.value ? null : me;
}

function close() {
  if (open.value) openMenu.value = null;
}

function togglePair() {
  if (paired.value) unpair();
  else pairWith(props.player.id);
  close();
}

function moderate(ban: boolean) {
  if (ban) emit("ban", props.player.id);
  else emit("kick", props.player.id);
  close();
}
</script>

<template>
  <div v-if="hasActions" class="player-menu" @keydown.escape="close">
    <button
      class="btn burger"
      type="button"
      :aria-label="`Actions for ${displayName(player)}`"
      :aria-expanded="open"
      :aria-controls="panelId"
      @click="toggle"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </svg>
    </button>
    <div v-if="open" :id="panelId" class="menu-panel" role="group" :aria-label="`Actions for ${displayName(player)}`">
      <button v-if="canPair" class="btn" type="button" @click="togglePair">{{ paired ? "Unpair" : "Pair" }}</button>
      <template v-if="state.self.moderator">
        <button class="btn" type="button" @click="moderate(false)">Kick</button>
        <button class="btn danger" type="button" @click="moderate(true)">Ban</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* Transparent to layout: the burger joins the player row's grid and the
   expanded panel spans a row of its own below it. */
.player-menu {
  display: contents;
}

.burger {
  min-width: 36px;
  padding: 0 8px;
}

.burger[aria-expanded="true"] {
  border-color: var(--accent);
  color: var(--accent);
}

.menu-panel {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.danger {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  color: var(--danger);
}

@media (pointer: coarse) {
  .burger {
    min-width: var(--tap);
  }
}
</style>
