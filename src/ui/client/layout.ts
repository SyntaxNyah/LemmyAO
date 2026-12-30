import { computed, reactive, ref } from "vue";
import { getFavouriteCharacters, settings, setFavouriteCharacters, setSetting } from "../../core/settings";
import { state } from "../../core/state";
import { setWardrobe, wardrobeCharacters } from "../../core/wardrobe";
import { loadLayout, type GroupRef, type PanelLayout, type Side } from "./panelLayout";
import { deviceKind } from "./deviceKind";
import type { TabId } from "./tabs";
import { parseLayoutFile, type LayoutFile } from "./layoutFile";
import { clearSharedLayout, mirrorLayout } from "./layoutStorage";

/** Edit mode shows knobs in the seams between panels; it isn't remembered. */
export const editingLayout = ref(false);

/** Portrait's viewport height while its knob is dragged; saved when it's let go. */
const dragging = ref<number | null>(null);

/** Portrait's viewport height as a fraction of the window, 0 for the default. */
export const portraitViewport = () => dragging.value ?? settings.layoutViewportPortrait;

export const setDragging = (value: number) => (dragging.value = Math.min(0.7, Math.max(0.2, value)));

export function commit() {
  if (dragging.value === null) return;
  setSetting("layoutViewportPortrait", dragging.value);
  dragging.value = null;
  mirrorLayout(loadLayout(settings.panelLayout, settings.tabOrder, deviceKind()), settings.layoutViewportPortrait);
}

export const layoutChanged = () => settings.layoutViewportPortrait !== 0 || settings.panelLayout !== "" || settings.tabOrder.length > 0;

export function resetLayout() {
  setSetting("layoutViewportPortrait", 0);
  setSetting("panelLayout", "");
  setSetting("tabOrder", []);
  clearSharedLayout();
}

/** The landscape panel arrangement; a draft overrides the saved one while something is dragged. */
const draftPanels = ref<PanelLayout | null>(null);
const savedPanels = computed(() => loadLayout(settings.panelLayout, settings.tabOrder, deviceKind()));
export const panels = computed(() => draftPanels.value ?? savedPanels.value);

export const previewPanels = (layout: PanelLayout) => (draftPanels.value = layout);

/** Saves the arrangement. `mirror` is false for a tab selection, which isn't a layout edit. */
export function savePanels(layout: PanelLayout = panels.value, mirror = true) {
  draftPanels.value = null;
  setSetting("panelLayout", JSON.stringify(layout));
  if (mirror) mirrorLayout(layout, settings.layoutViewportPortrait);
}

/** Applies a layout file chosen in Settings, replacing the current arrangement. */
export function applyLayoutText(text: string): LayoutFile {
  const file = parseLayoutFile(text);
  draftPanels.value = null;
  setSetting("panelLayout", JSON.stringify(file.panelLayout));
  setSetting("layoutViewportPortrait", file.layoutViewportPortrait);
  // A file exported without favourites leaves the current list alone. Folder
  // members are favourites too, even in a hand-made wardrobe file.
  if (file.favouriteCharacters !== undefined || file.wardrobe !== undefined) {
    const next = new Set(file.favouriteCharacters ?? getFavouriteCharacters(state.server.assetHost));
    if (file.wardrobe) for (const name of wardrobeCharacters(file.wardrobe)) next.add(name);
    setFavouriteCharacters(state.server.assetHost, next);
  }
  if (file.wardrobe !== undefined) setWardrobe(state.server.assetHost, file.wardrobe);
  mirrorLayout(file.panelLayout, file.layoutViewportPortrait);
  return file;
}

/** A tab being dragged in edit mode, and where it would land. */
export const tabDrag = reactive({
  tab: null as TabId | null,
  x: 0,
  y: 0,
  /** Where it lands: into a group at an index, or splitting a group. */
  target: null as
    | { kind: "into"; group: GroupRef; index: number; rect: DOMRect; label: string; marker?: DOMRect }
    | { kind: "split"; at: number[]; side: Side; rect: DOMRect; label: string; marker?: undefined }
    | null,
});
