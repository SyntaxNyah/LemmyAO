<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { PenaltyBar, RTAnimation, ShoutModifier, Side, TextColor } from "aolib-ts";
import { state } from "../../core/state";
import { settings, setSetting } from "../../core/settings";
import { draft, changeHealth, playTestimony, sendOOC, setMuted } from "../../core/commands";
import { characterFolder, loadOwnCharacter, selectEmote, setPosition } from "../../core/character";
import { RAINBOW, TEXT_COLORS } from "../textColors";
import EmoteTile from "./EmoteTile.vue";
import CaretIcon from "./CaretIcon.vue";
import { emotePageBounds, emotePageOf } from "./emotePages";
import { focusICInput } from "./focus";
import { charSelectOpen } from "./overlays";
import OffsetPad from "./OffsetPad.vue";
import { pulseOffsetPreview } from "./offsetPreview";
import ComboBox, { type ComboItem } from "../components/ComboBox.vue";

const character = computed(() => state.self.character);

const focusIC = inject(focusICInput, () => {});
function pickEmote(index: number) {
  selectEmote(index);
  focusIC();
}
const features = computed(() => new Set(state.server.features));

// Optional paging for huge sprite sets; off, the whole grid renders as before.
const emotePage = ref(0);
const emoteBounds = computed(() =>
  emotePageBounds(character.value?.emotes.length ?? 0, settings.emotePageSize, emotePage.value),
);
const emoteStart = computed(() => (settings.emotePaging ? emoteBounds.value.start : 0));
const visibleEmotes = computed(() => {
  const emotes = character.value?.emotes ?? [];
  return settings.emotePaging ? emotes.slice(emoteBounds.value.start, emoteBounds.value.end) : emotes;
});
const pagedEmotes = computed(() => settings.emotePaging && emoteBounds.value.count > 1);

// A smaller list, page size or character can leave the page out of range.
watch(
  () => emoteBounds.value.page,
  (page) => (emotePage.value = page),
);
// Opening the setting, or also changing its size, shows the chosen emote's page.
watch(
  [() => settings.emotePaging, () => settings.emotePageSize, () => state.self.emoteIndex],
  ([paging]) => {
    if (paging) emotePage.value = emotePageOf(state.self.emoteIndex, settings.emotePageSize);
  },
);

const showname = computed({
  get: () => draft.showname,
  set: (v: string) => {
    draft.showname = v;
    setSetting("showname", v);
  },
});
// Follows the setting, including a reset to defaults.
watch(
  () => settings.showname,
  (name) => (draft.showname = name),
  { immediate: true },
);

// Persistent opt-out: turning it on clears the per-message box and keeps it off.
const disablePreanim = computed({
  get: () => settings.disablePreanim,
  set: (v: boolean) => {
    setSetting("disablePreanim", v);
    if (v) draft.sendPreanim = false;
  },
});

const POSITIONS: [Side | "", string][] = [
  ["", "Default"],
  [Side.def, "Defense"],
  [Side.pro, "Prosecution"],
  [Side.jud, "Judge"],
  [Side.wit, "Witness"],
  [Side.hld, "Helper defense"],
  [Side.hlp, "Helper prosecution"],
  [Side.jur, "Jury"],
  [Side.sea, "Seance"],
];

function choosePosition(e: Event) {
  const position = (e.target as HTMLSelectElement).value as Side | "";
  setPosition(position);
  if (position) sendOOC(`/pos ${position}`);
}

const colors = Object.values(TextColor);
const dotFor = (c: TextColor) => (c === TextColor.rainbow ? RAINBOW : TEXT_COLORS[c].css);

const hasCustomShout = ref(false);
watch(
  () => character.value?.name,
  (name, _old, onCleanup) => {
    hasCustomShout.value = false;
    if (draft.shout === ShoutModifier.custom) draft.shout = ShoutModifier.none;
    if (!name) return;
    let current = true;
    onCleanup(() => (current = false));
    const folder = characterFolder(name);
    for (const ext of [".gif", ".webp", ".apng", ".png"]) {
      const probe = new Image();
      probe.onload = () => {
        if (current) hasCustomShout.value = true;
      };
      probe.src = `${folder}custom${ext}`;
    }
  },
  { immediate: true },
);

const showJudge = computed(
  () =>
    state.self.judgeControls === "shown" ||
    (state.self.judgeControls === "by_position" && draft.side === Side.jud),
);

const clampOffset = (value: number) => Math.min(100, Math.max(-100, Math.round(value)));

function setOffset(axis: "x" | "y", value: number) {
  draft.pair.offset[axis] = clampOffset(value);
  pulseOffsetPreview();
}

function editOffset(axis: "x" | "y", event: Event) {
  const input = event.target as HTMLInputElement;
  const text = input.value.trim();
  if (!text || text === "-") return;
  const value = Number(text);
  if (!Number.isFinite(value)) return;
  setOffset(axis, value);
  input.value = String(draft.pair.offset[axis]);
}

function syncOffset(axis: "x" | "y", event: Event) {
  (event.target as HTMLInputElement).value = String(draft.pair.offset[axis]);
}

function wheelOffset(axis: "x" | "y", event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) return;
  const locked = axis === "x" ? settings.offsetLockX : settings.offsetLockY;
  if (locked) return;
  const step = event.shiftKey ? 10 : 1;
  setOffset(axis, draft.pair.offset[axis] + (event.deltaY < 0 ? step : -step));
}

function resetOffsets() {
  draft.pair.offset.x = 0;
  draft.pair.offset.y = 0;
  pulseOffsetPreview();
}

const openCharacterSelect = () => (charSelectOpen.value = true);

const muteQuery = ref("");
const muteResults = computed(() => {
  const q = muteQuery.value.trim().toLowerCase();
  const out: ComboItem[] = [];
  state.characters.forEach((c, id) => {
    if (out.length < 50 && c?.name.toLowerCase().includes(q)) {
      const muted = state.self.muted.includes(id);
      out.push({ key: id, label: c.name, hint: muted ? "Unmute" : "Mute", selected: muted });
    }
  });
  return out;
});

const pickedName = computed(() => state.characters[state.self.charId]?.name ?? "");
</script>

<template>
  <div class="ic-controls">
    <template v-if="character && (!character.live2d || !settings.live2d)">
      <div class="emotes" role="listbox" aria-label="Emotes">
        <EmoteTile
          v-for="(emote, i) in visibleEmotes"
          :key="emote.index"
          :character="character.name"
          :emote="emote"
          :selected="state.self.emoteIndex === emoteStart + i"
          @select="pickEmote(emoteStart + i)"
        />
      </div>
      <nav v-if="pagedEmotes" class="pager" aria-label="Emote pages">
        <button
          class="page-arrow"
          type="button"
          aria-label="Previous emote page"
          title="Previous page"
          :disabled="emoteBounds.page === 0"
          @click="emotePage = emoteBounds.page - 1"
        >
          <CaretIcon direction="left" />
        </button>
        <span class="page-count" aria-live="polite">{{ emoteBounds.page + 1 }} / {{ emoteBounds.count }}</span>
        <button
          class="page-arrow"
          type="button"
          aria-label="Next emote page"
          title="Next page"
          :disabled="emoteBounds.page >= emoteBounds.count - 1"
          @click="emotePage = emoteBounds.page + 1"
        >
          <CaretIcon direction="right" />
        </button>
      </nav>
    </template>
    <p v-else-if="character?.live2d" class="emotes-status" role="status" data-live2d-note>
      Live2D character — pick her costume and animation in the <strong>Live2D</strong> tab. Her sprite buttons are hidden.
    </p>
    <p v-else-if="state.self.characterLoad === 'loading'" class="emotes-status" role="status">Loading {{ pickedName }}…</p>
    <p v-else-if="state.self.characterLoad === 'failed'" class="emotes-status" role="alert">
      Couldn't load {{ pickedName }}'s emotes.
      <button class="btn" @click="loadOwnCharacter(state.self.charId)">Retry</button>
    </p>

    <div class="name-row">
      <label class="field grow">
        <span class="field-label">Name</span>
        <input v-model.lazy="showname" class="input" placeholder="Pick a name…" maxlength="30" />
      </label>
    </div>

    <div class="fields">
      <label class="field">
        <span class="field-label">Text color</span>
        <span class="color-select" :class="{ rainbow: draft.color === TextColor.rainbow }">
          <span class="dot" :style="{ background: dotFor(draft.color) }" aria-hidden="true"></span>
          <select v-model="draft.color" class="input select" :style="{ color: TEXT_COLORS[draft.color].css }">
            <option v-for="c in colors" :key="c" :value="c" :style="{ color: TEXT_COLORS[c].css }">
              {{ TEXT_COLORS[c].label }}
            </option>
          </select>
        </span>
      </label>
      <label class="field">
        <span class="field-label">Side</span>
        <select class="input select" :value="state.self.position" @change="choosePosition">
          <option v-for="[value, label] in POSITIONS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="field">
        <span class="field-label">Shout</span>
        <select v-model="draft.shout" class="input select">
          <option :value="ShoutModifier.none">None</option>
          <option :value="ShoutModifier.hold_it">Hold it!</option>
          <option :value="ShoutModifier.objection">Objection!</option>
          <option :value="ShoutModifier.take_that">Take that!</option>
          <option v-if="hasCustomShout" :value="ShoutModifier.custom">Custom</option>
        </select>
      </label>
      <label v-if="features.has('effects')" class="field">
        <span class="field-label">Effect</span>
        <select
          class="input select"
          :value="`${draft.effect.name}|${draft.effect.folder}|${draft.effect.sound}`"
          @change="
            ([draft.effect.name, draft.effect.folder, draft.effect.sound] = ($event.target as HTMLSelectElement).value.split('|'))
          "
        >
          <option value="||">None</option>
          <option value="realization||sfx-realization">Realization</option>
          <option value="confetti||sfx-gallerycheer">Confetti</option>
          <option value="rain-weak||sfx-rain">Weak rain</option>
          <option value="rain||sfx-rain">Rain</option>
          <option value="rain-strong||sfx-rain">Strong rain</option>
        </select>
      </label>
    </div>

    <section class="group">
      <h3>Emote options</h3>
      <div class="options">
        <label class="check"><input v-model="draft.sendPreanim" type="checkbox" :disabled="settings.disablePreanim" /> Preanim</label>
        <label class="check"><input v-model="draft.sendSfx" type="checkbox" /> SFX</label>
        <label class="check"><input v-model="draft.flip" type="checkbox" /> Flip</label>
        <label class="check"><input v-model="draft.flash" type="checkbox" /> Flash</label>
        <label class="check"><input v-model="draft.screenshake" type="checkbox" /> Shake</label>
        <label class="check"><input v-model="draft.nonInterrupting" type="checkbox" /> Non-interrupting preanim</label>
        <label class="check"><input v-model="draft.loopSfx" type="checkbox" /> Looping SFX</label>
        <label v-if="features.has('effects')" class="check"><input v-model="draft.additive" type="checkbox" /> Additive</label>
        <label class="check" title="Never send preanimations for your own messages">
          <input v-model="disablePreanim" type="checkbox" />
          Disable preanim
        </label>
      </div>
    </section>

    <section v-if="showJudge" class="group">
      <h3>Judge</h3>
      <div class="judge">
        <button class="btn" @click="playTestimony(RTAnimation.witness_testimony)">Witness testimony</button>
        <button class="btn" @click="playTestimony(RTAnimation.cross_examination)">Cross-examination</button>
        <button class="btn" @click="playTestimony(RTAnimation.not_guilty)">Not guilty</button>
        <button class="btn" @click="playTestimony(RTAnimation.guilty)">Guilty</button>
        <span class="hp">
          Defense
          <button class="btn" aria-label="Lower defense health" @click="changeHealth(PenaltyBar.defense, -1)">−</button>
          <button class="btn" aria-label="Raise defense health" @click="changeHealth(PenaltyBar.defense, 1)">+</button>
        </span>
        <span class="hp">
          Prosecution
          <button class="btn" aria-label="Lower prosecution health" @click="changeHealth(PenaltyBar.prosecution, -1)">−</button>
          <button class="btn" aria-label="Raise prosecution health" @click="changeHealth(PenaltyBar.prosecution, 1)">+</button>
        </span>
      </div>
    </section>

    <section class="group">
      <h3>Position</h3>
      <div class="offsets">
        <div class="pad-col">
          <OffsetPad
            v-model:x="draft.pair.offset.x"
            v-model:y="draft.pair.offset.y"
            :lock-x="settings.offsetLockX"
            :lock-y="settings.offsetLockY || !features.has('y_offset')"
          />
          <button class="btn" :disabled="!draft.pair.offset.x && !draft.pair.offset.y" @click="resetOffsets">Reset</button>
        </div>
        <div class="pad-side">
          <dl class="readout">
            <dt><label for="offset-x">Horizontal</label></dt>
            <dd>
              <span class="offset-value">
                <input
                  id="offset-x"
                  class="offset-input"
                  type="number"
                  inputmode="numeric"
                  min="-100"
                  max="100"
                  step="1"
                  title="Type a value or scroll to adjust"
                  :value="draft.pair.offset.x"
                  :disabled="settings.offsetLockX"
                  @input="editOffset('x', $event)"
                  @blur="syncOffset('x', $event)"
                  @wheel.prevent="wheelOffset('x', $event)"
                />
                <span aria-hidden="true">%</span>
              </span>
            </dd>
            <template v-if="features.has('y_offset')">
              <dt><label for="offset-y">Vertical</label></dt>
              <dd>
                <span class="offset-value">
                  <input
                    id="offset-y"
                    class="offset-input"
                    type="number"
                    inputmode="numeric"
                    min="-100"
                    max="100"
                    step="1"
                    title="Type a value or scroll to adjust"
                    :value="draft.pair.offset.y"
                    :disabled="settings.offsetLockY"
                    @input="editOffset('y', $event)"
                    @blur="syncOffset('y', $event)"
                    @wheel.prevent="wheelOffset('y', $event)"
                  />
                  <span aria-hidden="true">%</span>
                </span>
              </dd>
            </template>
          </dl>
          <label class="check">
            <input type="checkbox" :checked="settings.offsetLockX" @change="setSetting('offsetLockX', ($event.target as HTMLInputElement).checked)" />
            Lock X
          </label>
          <label v-if="features.has('y_offset')" class="check">
            <input type="checkbox" :checked="settings.offsetLockY" @change="setSetting('offsetLockY', ($event.target as HTMLInputElement).checked)" />
            Lock Y
          </label>
        </div>
      </div>
    </section>

    <section class="group">
      <h3>Character</h3>
      <button class="btn" @click="openCharacterSelect">Change character</button>
    </section>

    <section class="group">
      <h3>Mute</h3>
      <div class="mute">
        <ComboBox
          v-model="muteQuery"
          :items="muteResults"
          label="Characters to mute"
          placeholder="Search characters to mute…"
          empty-text="No characters match."
          stay-open
          @pick="(item) => setMuted(Number(item.key), !item.selected)"
        />
        <div v-if="state.self.muted.length" class="chips" aria-label="Muted characters">
          <button v-for="id in state.self.muted" :key="id" class="chip-muted" :title="`Unmute ${state.characters[id]?.name}`" @click="setMuted(id, false)">
            {{ state.characters[id]?.name ?? `#${id}` }} <span aria-hidden="true">×</span>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ic-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px 0;
}

/* Padding is lost when the content overflows the panel, so leave room with a spacer. */
.ic-controls::after {
  content: "";
  flex: none;
  height: max(22px, env(safe-area-inset-bottom));
}

.emotes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
  gap: 6px;
}

.emotes-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text-muted);
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.page-arrow {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface-2);
  color: var(--text);
  font-size: 16px;
  cursor: pointer;
}

.page-arrow:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}

.page-arrow:disabled {
  opacity: 0.4;
  cursor: default;
}

.page-count {
  min-width: 44px;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

@media (pointer: coarse) {
  .page-arrow {
    width: var(--tap);
    height: var(--tap);
  }
}

.options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.options label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.options .check:has(input:disabled) {
  opacity: 0.5;
  cursor: not-allowed;
}

.options .check:has(input:disabled) input {
  cursor: not-allowed;
}

.select {
  width: auto;
  min-height: 40px;
  padding: 0 8px;
}

.color-select {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.color-select .dot {
  position: absolute;
  left: 10px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--border);
  pointer-events: none;
}

.color-select .select {
  padding-left: 30px;
  font-weight: 600;
}

/* A select can't paint gradient text, so Rainbow gets a gradient dot and plain label. */
.color-select.rainbow .select {
  color: var(--text) !important;
}

.color-select option {
  background: var(--surface);
}

.name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}

.fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field.grow {
  flex: 1 1 220px;
}

.field-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.fields .select,
.fields .color-select {
  width: 100%;
}

.group .field {
  max-width: 360px;
}

.offsets {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  max-width: 480px;
}

.pad-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pad-side {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.readout {
  display: grid;
  grid-template-columns: auto auto;
  align-items: center;
  gap: 6px 10px;
  margin: 0;
  font-size: 13px;
}

.readout dt {
  color: var(--text-muted);
  font-weight: 600;
}

.readout dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.offset-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.offset-input {
  width: 64px;
  min-height: 36px;
  padding: 0 4px 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.offset-input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.offset-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* The global coarse-pointer rule is overridden by this input's own 13px. */
@media (pointer: coarse) {
  .offset-input {
    font-size: 16px;
  }
}

.offset-value span {
  color: var(--text-muted);
  font-size: 12px;
}

.mute {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 360px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip-muted {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.group h3 {
  margin: 4px 0 8px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.judge {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.hp {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  color: var(--text-muted);
}

.hp .btn {
  min-width: 36px;
  padding: 0;
}

</style>
