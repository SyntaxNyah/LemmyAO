import { ref } from "vue";

/**
 * The person zoom currently selected in the Live2D tab. Kept reactive so the
 * viewport offset ghost can follow wheel/pinch zoom changes without reloading
 * the costume.
 */
export const live2dPreviewZoom = ref<number | null>(null);
