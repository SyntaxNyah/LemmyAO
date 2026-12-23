<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, reactive, ref, watch } from "vue";
import { focusICInput } from "./focus";
import { useInputHistory } from "./useInputHistory";
import { mountViewport } from "../../viewport/mount";
import VoiceSpeakers from "./VoiceSpeakers.vue";
import PenaltyBars from "./PenaltyBars.vue";
import ICLog from "./ICLog.vue";
import ICControls from "./ICControls.vue";
import Live2DPanel from "./Live2DPanel.vue";
import SettingsPanel from "./SettingsPanel.vue";
import { DEFAULT_TABS, type TabId } from "./tabs";
import { draft, sendIC } from "../../core/commands";
import { getPairOrder } from "../../dom/pairOrder";
import { resizeChatbox } from "../../dom/resizeChatbox";
import OOCChat from "./OOCChat.vue";
import BackgroundPanel from "./BackgroundPanel.vue";
import EvidencePanel from "./EvidencePanel.vue";
import IniswapPanel from "./IniswapPanel.vue";
import { state } from "../../core/state";
import AreasPanel from "./AreasPanel.vue";
import MusicPanel from "./MusicPanel.vue";
import PlayersPanel from "./PlayersPanel.vue";
import OffsetGhost from "./OffsetGhost.vue";
import CharacterSelect from "./CharacterSelect.vue";
import LoadingOverlay from "./LoadingOverlay.vue";
import ConnectionOverlay from "./ConnectionOverlay.vue";
import ServerAlert from "./ServerAlert.vue";
import { offsetPreview } from "./offsetPreview";
import SeamKnob from "./SeamKnob.vue";
import { editingLayout, panels, portraitViewport, savePanels, tabDrag } from "./layout";
import { settings } from "../../core/settings";
import { allGroups, flatTabs, showTab } from "./panelLayout";
import { groupKey, SCREEN_EDGE } from "./tabDrag";
import TabStrip from "./TabStrip.vue";
import PanelTree from "./PanelTree.vue";
import { UI_SCALE_LABELS, stepUiScale, uiScaleFor, uiScaleNotice, uiScaleStyle, zoneAt } from "./uiScale";

// Landscape: a tree of split groups (see panelLayout.ts), the viewport among the
// tabs. Portrait: the viewport on top, then every other tab in one strip. Panels
// stay mounted in one layer and are placed over the slot of the group showing
// them, so moving a tab never remounts it.
const landscapeQuery = window.matchMedia("(orientation: landscape)");
const touchQuery = window.matchMedia("(pointer: coarse)");
const isLandscape = ref(landscapeQuery.matches);
let widthAtFlip = window.innerWidth;
const typing = () => document.activeElement?.matches("input, textarea, [contenteditable]") ?? false;
const onOrientation = (e: MediaQueryListEvent) => {
  // An on-screen keyboard (interactive-widget=resizes-content) shrinks only the height, which isn't a rotation.
  if (touchQuery.matches && typing() && window.innerWidth === widthAtFlip) return;
  widthAtFlip = window.innerWidth;
  isLandscape.value = e.matches;
};

const portraitTabs = computed(() => flatTabs(panels.value).filter((t) => t !== "viewport"));
// Turning to portrait lands on the first tab showing in landscape.
const firstShown = () => allGroups(panels.value).map(({ group }) => group.active).find((t) => t && t !== "viewport") ?? portraitTabs.value[0];
const portraitTab = ref<TabId>(firstShown());
watch(isLandscape, (landscape) => {
  if (!landscape) portraitTab.value = firstShown();
});

function select(tab: TabId) {
  // A selection changes which tab is active, not how the panels are arranged;
  // don't rewrite the shared cookie on every click.
  if (isLandscape.value) savePanels(showTab(panels.value, tab), false);
  else portraitTab.value = tab;
}

/** The slot a tab's panel is shown in, or null when it's hidden. */
function slotOf(tab: TabId): string | null {
  if (!isLandscape.value) return tab === "viewport" ? "portrait-viewport" : portraitTab.value === tab ? "portrait" : null;
  const found = allGroups(panels.value).find(({ group }) => group.active === tab);
  return found ? groupKey(found.ref) : null;
}

const shell = ref<HTMLElement>();
/** Extra composer height beyond one line; it grows downward into the layout. */
const icExtra = ref(0);
const slotEls = new Map<string, HTMLElement>();
const slotRects = reactive<Record<string, { left: number; top: number; width: number; height: number }>>({});
let slotObserver: ResizeObserver | undefined;

function measureSlots() {
  if (!shell.value) return;
  const base = shell.value.getBoundingClientRect();
  for (const [key, el] of slotEls) {
    if (!el.isConnected) {
      slotEls.delete(key);
      delete slotRects[key];
      continue;
    }
    const r = el.getBoundingClientRect();
    const next = { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height };
    const now = slotRects[key];
    // Only real changes: writing equal values would re-render, and re-rendering calls the slot refs again.
    if (!now || now.left !== next.left || now.top !== next.top || now.width !== next.width || now.height !== next.height) {
      slotRects[key] = next;
    }
  }
}

// One stable callback per slot, so re-renders don't detach and reattach it.
const slotRefFns = new Map<string, (el: unknown) => void>();
function slotRef(key: string) {
  let fn = slotRefFns.get(key);
  if (!fn) {
    fn = (el) => {
      // Vue calls function refs on every update; only a new element needs work.
      if (!(el instanceof HTMLElement) || slotEls.get(key) === el) return;
      slotEls.set(key, el);
      slotObserver?.observe(el);
      void nextTick(measureSlots);
    };
    slotRefFns.set(key, fn);
  }
  return fn;
}

function panelStyle(tab: TabId) {
  const key = slotOf(tab);
  const rect = key ? slotRects[key] : undefined;
  if (!rect) return { display: "none" };
  // The viewport panel grows into the composer; its neighboring group below is
  // pushed by applyComposerPush(), so that group's slot/tab strip move with it.
  const height = rect.height + (tab === "viewport" ? icExtra.value : 0);
  return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${height}px` };
}

watch(
  [panels, isLandscape, editingLayout],
  () => {
    resetComposerPush();
    void nextTick(measureSlots);
    void nextTick(growICInput);
  },
  { deep: true },
);

const tabLabel = (id: TabId) => DEFAULT_TABS.find((t) => t.id === id)!.label;

const stripMarker = computed(() => (tabDrag.target?.kind === "into" ? (tabDrag.target.marker ?? null) : null));
const boxStyle = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });

// While a tab is dragged: every landscape panel area, in page coordinates.
const dropZones = computed(() => {
  if (!tabDrag.tab || !shell.value) return [];
  const base = shell.value.getBoundingClientRect();
  return Object.entries(slotRects)
    .filter(([key]) => !key.startsWith("portrait"))
    .map(([key, r]) => ({
      key,
      style: { left: `${base.left + r.left}px`, top: `${base.top + r.top}px`, width: `${r.width}px`, height: `${r.height}px` },
    }));
});

// The band along the screen's edges that adds a full-height or full-width panel.
const treeEl = ref<HTMLElement>();
const screenEdge = computed(() => {
  if (!tabDrag.tab || !treeEl.value) return null;
  const r = treeEl.value.getBoundingClientRect();
  return { ...boxStyle(r), borderWidth: `${SCREEN_EDGE}px` };
});

const layoutVars = computed(() => {
  const vars: Record<string, string> = {
    "--aspect": settings.widescreen ? `${16 / 9}` : `${4 / 3}`,
    // The composer grows downward; portrait reserves that space in its viewport row.
    "--ic-extra": `${icExtra.value}px`,
    // Ctrl+wheel over the IC view scales the courtroom chat text, not the input.
    "--ic-text-scale": String(uiScaleFor("ic")),
  };
  if (portraitViewport()) vars["--viewport-height"] = `${portraitViewport() * 100}dvh`;
  return vars;
});

const presenting = computed(() => (draft.evidence >= 0 ? state.evidence[draft.evidence] : undefined));

// Function refs: inside the panels' v-for, plain refs would collect arrays.
let viewportHost: HTMLElement | undefined;
let icInput: HTMLTextAreaElement | undefined;
const setViewportHost = (el: unknown) => (viewportHost = el as HTMLElement);
const setICInput = (el: unknown) => {
  const next = el instanceof HTMLTextAreaElement ? el : undefined;
  if (next === icInput) return;
  icInput = next;
  if (next) void nextTick(growICInput);
};
provide(focusICInput, () => icInput?.focus());

const icHistory = useInputHistory({
  channel: "ic",
  value: () => draft.message,
  setValue: (value) => {
    draft.message = value;
  },
  input: () => icInput,
  multiline: true,
});

/** Evidence and pair order still live in legacy code; copy them into the draft, then send. */
function sendMessage() {
  draft.pair.order = getPairOrder();
  const message = draft.message;
  if (!sendIC()) return;
  icHistory.record(message);
  void nextTick(growICInput);
}

let pushedGroup: HTMLElement | null = null;
let pushedViewportGroup: HTMLElement | null = null;
let viewportGroupBaseHeight = 0;

/** Drops the temporary group constraints before a new layout measurement. */
function resetComposerPush() {
  if (pushedGroup) pushedGroup.style.marginTop = "";
  if (pushedViewportGroup) pushedViewportGroup.style.minHeight = "";
  pushedGroup = null;
  pushedViewportGroup = null;
  viewportGroupBaseHeight = 0;
}

/**
 * Pushes the first group below the viewport down by the composer's extra
 * height. Moving the group (not just its panel) keeps its tab strip, slot and
 * all panel contents aligned; flexbox shrinks that group to make room. The
 * viewport group keeps its base height so the stage doesn't shrink too.
 */
function applyComposerPush() {
  const viewportKey = slotOf("viewport");
  const viewportSlot = viewportKey ? slotEls.get(viewportKey) : undefined;
  const viewportGroup = viewportSlot?.closest<HTMLElement>(".group");
  // Only a column has a meaningful group below; a row's next item is beside it.
  const parent = viewportGroup?.parentElement;
  let target: HTMLElement | null = null;
  if (parent?.classList.contains("column")) {
    let sibling = viewportGroup!.nextElementSibling;
    while (sibling instanceof HTMLElement && !sibling.hasAttribute("data-split-item")) sibling = sibling.nextElementSibling;
    if (sibling instanceof HTMLElement) target = sibling;
  }
  const pushing = isLandscape.value && icExtra.value > 0 && !!target;
  if (!pushing) {
    resetComposerPush();
    return;
  }
  if (pushedGroup && pushedGroup !== target) pushedGroup.style.marginTop = "";
  if (pushedViewportGroup && pushedViewportGroup !== viewportGroup) pushedViewportGroup.style.minHeight = "";
  if (!viewportGroupBaseHeight) viewportGroupBaseHeight = viewportGroup!.getBoundingClientRect().height;
  viewportGroup!.style.minHeight = `${viewportGroupBaseHeight}px`;
  target!.style.marginTop = `${icExtra.value}px`;
  pushedGroup = target;
  pushedViewportGroup = viewportGroup!;
}

/**
 * Grow the IC composer like Discord: one line at rest, taller for wrapped or
 * multi-line text, then scroll once it reaches the CSS max-height.
 */
function growICInput() {
  const input = icInput;
  // A hidden tab panel has no layout; focus or showing the viewport grows it.
  if (!input || !input.offsetParent) {
    icExtra.value = 0;
    applyComposerPush();
    return;
  }
  const max = Number.parseFloat(getComputedStyle(input).maxHeight);
  const limit = Number.isFinite(max) && max > 0 ? max : Math.min(320, window.innerHeight * 0.4);
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, limit)}px`;
  input.style.overflowY = input.scrollHeight > limit ? "auto" : "hidden";
  const min = Number.parseFloat(getComputedStyle(input).minHeight);
  icExtra.value = Number.isFinite(min) && min > 0 ? Math.max(0, Math.round(input.offsetHeight - min)) : 0;
  applyComposerPush();
  void nextTick(measureSlots);
}

/** Enter sends like the old single-line input; Shift+Enter inserts a newline. */
function onICKeydown(event: KeyboardEvent) {
  if (icHistory.onKeydown(event)) return;
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  sendMessage();
}

const resizeICInput = (): void => {
  // The group's base height changes with the window; recapture it after layout.
  resetComposerPush();
  void nextTick(growICInput);
};
watch(
  () => draft.message,
  () => void nextTick(growICInput),
);
watch(
  () => uiScaleFor("ic"),
  () => {
    if (slotOf("viewport")) void nextTick(resizeChatbox);
  },
);
watch(
  () => slotOf("viewport"),
  (slot) => {
    if (slot) {
      void nextTick(growICInput);
      void nextTick(resizeChatbox);
    }
  },
);

/** Ctrl+wheel over a panel changes that panel's text/UI size, not the page's. */
function onUiScaleWheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return;
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  if (!delta) return;
  // Never let Ctrl+wheel turn into browser page zoom. Outside a zone it is a no-op.
  event.preventDefault();
  const zone = zoneAt(event.target);
  if (zone) stepUiScale(zone, delta < 0 ? 1 : -1);
}

const scaleOfPanel = (id: TabId) => (id === "viewport" ? undefined : uiScaleStyle(id));
const zoneOfPanel = (id: TabId) => (id === "viewport" ? undefined : id);
const scrollers: Partial<Record<TabId, { onVisible: () => void }>> = {};
const keepRef = (id: TabId) => (el: unknown) => {
  if (el) scrollers[id] = el as { onVisible: () => void };
};

// A log can't follow new entries while hidden, so let it catch up when shown.
watch(
  () => (["log", "ooc"] as const).map((id) => slotOf(id)),
  async () => {
    await nextTick();
    for (const id of ["log", "ooc"] as const) if (slotOf(id)) scrollers[id]?.onVisible();
  },
);

onMounted(() => {
  slotObserver = new ResizeObserver(measureSlots);
  slotObserver.observe(shell.value!);
  for (const el of slotEls.values()) slotObserver.observe(el);
  measureSlots();
  mountViewport(viewportHost!);
  landscapeQuery.addEventListener("change", onOrientation);
  window.addEventListener("resize", measureSlots);
  window.addEventListener("resize", resizeICInput);
});
onUnmounted(() => {
  landscapeQuery.removeEventListener("change", onOrientation);
  window.removeEventListener("resize", measureSlots);
  window.removeEventListener("resize", resizeICInput);
  slotObserver?.disconnect();
});
</script>

<template>
  <div
    ref="shell"
    class="shell"
    :class="[isLandscape ? 'landscape' : 'portrait', { editing: editingLayout }]"
    :style="layoutVars"
    @wheel="onUiScaleWheel"
  >
    <template v-if="!isLandscape">
      <div :ref="slotRef('portrait-viewport')" class="portrait-viewport"></div>
      <div class="portrait-tabs">
        <TabStrip :tabs="portraitTabs" :active="portraitTab" :group="null" @select="select" />
        <div :ref="slotRef('portrait')" class="slot"></div>
      </div>
    </template>
    <div v-else ref="treeEl" class="tree">
      <PanelTree :node="panels.root" :path="[]" :slot-ref="slotRef" @select="select" />
    </div>

    <!-- Every panel stays mounted, placed over the slot of the group showing it. -->
    <div
      v-for="t in DEFAULT_TABS"
      :key="t.id"
      class="panel"
      :style="[panelStyle(t.id), scaleOfPanel(t.id)]"
      :data-ui-scale="zoneOfPanel(t.id)"
      :data-ui-wheel-zone="t.id === 'viewport' ? 'ic' : undefined"
      role="tabpanel"
      :aria-label="t.label"
    >
      <div v-if="t.id === 'viewport'" class="viewport-panel">
        <div class="viewport-box">
          <div class="viewport-frame" :class="{ 'offset-previewing': offsetPreview }">
            <div :ref="setViewportHost" class="legacy viewport"></div>
            <OffsetGhost v-if="offsetPreview" />
            <VoiceSpeakers />
            <PenaltyBars />
          </div>
        </div>
        <form class="ic-input" @submit.prevent="sendMessage">
          <button
            v-if="presenting"
            type="button"
            class="presenting"
            :title="`Presenting ${presenting.name} with your next message. Click to cancel.`"
            @click="draft.evidence = -1"
          >
            Presenting {{ presenting.name }} <span aria-hidden="true">×</span>
          </button>
          <textarea
            id="client_inputbox"
            :ref="setICInput"
            v-model="draft.message"
            class="input"
            rows="1"
            placeholder="Say something…"
            aria-label="IC message"
            autocomplete="off"
            enterkeyhint="send"
            @keydown="onICKeydown"
            @input="icHistory.onInput"
          ></textarea>
          <button class="btn btn-primary send" type="submit" aria-label="Send" title="Send">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10.1 15 12 3.4 13.9Z" fill="currentColor" />
            </svg>
          </button>
        </form>
      </div>
      <ICControls v-else-if="t.id === 'emotes'" />
      <ICLog v-else-if="t.id === 'log'" :ref="keepRef('log')" />
      <Live2DPanel v-else-if="t.id === 'live2d'" />
      <OOCChat v-else-if="t.id === 'ooc'" :ref="keepRef('ooc')" />
      <AreasPanel v-else-if="t.id === 'areas'" />
      <MusicPanel v-else-if="t.id === 'music'" />
      <BackgroundPanel v-else-if="t.id === 'background'" />
      <EvidencePanel v-else-if="t.id === 'evidence'" />
      <PlayersPanel v-else-if="t.id === 'players'" />
      <IniswapPanel v-else-if="t.id === 'iniswap'" />
      <SettingsPanel v-else />
    </div>

    <template v-if="tabDrag.tab">
      <!-- Where a tab can go: every panel, and the edges that split it. -->
      <div v-for="zone in dropZones" :key="zone.key" class="drop-zone" :style="zone.style">
        <span class="split-zone left">←</span>
        <span class="split-zone right">→</span>
        <span class="split-zone top">↑</span>
        <span class="split-zone bottom">↓</span>
      </div>
      <div v-if="screenEdge" class="screen-edge" :style="screenEdge"></div>
      <div v-if="tabDrag.target && !tabDrag.target.marker" class="drop-target" :style="boxStyle(tabDrag.target.rect)">
        <span class="drop-label">{{ tabDrag.target.label }}</span>
      </div>
      <template v-if="tabDrag.target && stripMarker">
        <div class="drop-strip" :style="boxStyle(tabDrag.target.rect)"></div>
        <div class="drop-marker" :style="boxStyle(stripMarker)"></div>
      </template>
      <div class="drag-ghost" :style="{ left: `min(${tabDrag.x}px, calc(100vw - 160px))`, top: `${tabDrag.y}px` }">
        <span aria-hidden="true">⠿</span>{{ tabLabel(tabDrag.tab) }}
      </div>
    </template>

    <SeamKnob v-if="editingLayout && !isLandscape" class="seam-viewport" />

    <div v-if="uiScaleNotice" class="ui-scale-notice" role="status" aria-live="polite" data-ui-scale-notice>
      {{ UI_SCALE_LABELS[uiScaleNotice.zone] }} <span>{{ uiScaleNotice.percent }}%</span>
    </div>

    <CharacterSelect />
    <LoadingOverlay />
    <ConnectionOverlay />
    <ServerAlert />
  </div>
</template>

<style scoped>
.shell {
  display: grid;
  height: 100dvh;
  overflow: clip;
  /* Installed on a phone, the page runs under the status bar and notch; the panels pad the bottom themselves. */
  padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
  background: var(--bg);
}

.portrait {
  grid-template:
    "viewport" auto
    "tabs" 1fr
    / minmax(0, 1fr);
}

.landscape {
  grid-template: "tree" 1fr / minmax(0, 1fr);
}

/* Room for the viewport and the message bar; the panel shows both. */
.portrait-viewport {
  grid-area: viewport;
  height: calc(min(100vw / var(--aspect), var(--viewport-height, 55dvh)) + 52px + var(--ic-extra, 0px));
}

.viewport-panel {
  display: flex;
  flex-direction: column;
}

/* The viewport fits its panel at its aspect ratio, letterboxed. */
.viewport-box {
  display: grid;
  flex: 1;
  place-items: center;
  min-height: 0;
  container-type: size;
  background: #000;
}

.viewport-frame {
  position: relative;
  width: min(100cqw, 100cqh * var(--aspect));
}

/* While the offset ghost is visible it is the only animated character: the
   live rig underneath would otherwise play the same animation at a different
   phase/offset (the double-animation overlay bug). */
.viewport-frame.offset-previewing :deep(.client_char_spine),
.viewport-frame.offset-previewing :deep(.client_char_3d),
.viewport-frame.offset-previewing :deep(.client_char > img) {
  visibility: hidden;
}

/* The full courtroom view is three screens wide and pans inside the frame. */
.viewport {
  position: relative;
  overflow: hidden;
}

.seam-viewport {
  grid-area: viewport;
  align-self: end;
  justify-self: center;
  transform: translateY(50%);
}

.ic-input {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  width: 100%;
  margin: 0 auto;
  padding: 6px;
  background: var(--surface);
}

.ic-input .input {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  line-height: 1.3;
  overflow-y: hidden;
  resize: none;
}

.presenting {
  flex: none;
  max-width: 40%;
  overflow: hidden;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  color: var(--accent);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.ic-input .send {
  width: 44px;
  min-height: 40px;
  padding: 0;
}

.shell {
  position: relative;
}

.portrait-tabs {
  grid-area: tabs;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.tree {
  grid-area: tree;
  display: flex;
  min-width: 0;
  min-height: 0;
}

/* Empty boxes the panels are placed over. */
.slot {
  position: relative;
  flex: 1;
  min-height: 0;
}

.panel {
  position: absolute;
  z-index: 1;
  overflow-y: auto;
}

/* Panels size their contents in percentages of this. */
.panel > * {
  height: 100%;
}

/* Ctrl+wheel resizes one panel at a time. Inside a zoomed element percentages
   already resolve in its coordinate space, so 100% still fills the slot. */
.panel[data-ui-scale] > * {
  width: 100%;
  height: 100%;
  zoom: var(--ui-scale, 1);
}

.ui-scale-notice {
  position: fixed;
  left: 50%;
  bottom: max(18px, env(safe-area-inset-bottom));
  z-index: 43;
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.28);
  color: var(--text);
  font-size: 13px;
  pointer-events: none;
  transform: translateX(-50%);
}

.ui-scale-notice span {
  margin-left: 4px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.editing .slot {
  outline: 1px dashed color-mix(in srgb, var(--accent) 40%, transparent);
  outline-offset: -4px;
}

/* Drag feedback sits above the panels and never takes the pointer. */
.drop-zone,
.screen-edge,
.drop-target,
.drop-strip,
.drop-marker,
.drag-ghost {
  position: fixed;
  pointer-events: none;
}

/* Dims the panels so the drop areas read clearly. */
.drop-zone {
  z-index: 38;
  border: 2px dashed color-mix(in srgb, var(--accent) 60%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--bg) 70%, transparent);
}

/* A panel's outer quarters split it. */
.split-zone {
  position: absolute;
  display: grid;
  place-items: center;
  color: color-mix(in srgb, var(--accent) 70%, var(--text));
  font-size: 18px;
  font-weight: 700;
}

.split-zone.left,
.split-zone.right {
  top: 0;
  bottom: 0;
  width: 25%;
}

.split-zone.left {
  left: 0;
}

.split-zone.right {
  right: 0;
}

.split-zone.top,
.split-zone.bottom {
  right: 25%;
  left: 25%;
  height: 25%;
}

.split-zone.top {
  top: 0;
}

.split-zone.bottom {
  bottom: 0;
}

.screen-edge {
  z-index: 39;
  border-style: solid;
  border-color: color-mix(in srgb, var(--accent) 35%, transparent);
}

.drop-target {
  z-index: 40;
  display: grid;
  place-items: center;
  border: 2px solid var(--accent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}

.drop-label {
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-contrast);
  font-weight: 600;
}

.drop-strip {
  z-index: 40;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.drop-marker {
  z-index: 41;
  border-radius: 2px;
  background: var(--accent);
  box-shadow: 0 0 6px var(--accent);
}

.drag-ghost {
  z-index: 42;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text);
  font-weight: 600;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.45);
  /* Below and right of the pointer, so it never hides the spot being dropped on. */
  transform: translate(14px, 16px) rotate(-2deg);
}
</style>
