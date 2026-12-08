import { ref } from "vue";

/**
 * Areas-panel UI state that must survive switching tabs (the panel unmounts).
 * These are session-local; the panel clears them on a reconnect.
 */
export const expandedHubs = ref(new Set<number>());
export const collapsedPeople = ref(new Set<string>());
