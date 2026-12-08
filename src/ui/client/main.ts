import { createApp } from "vue";
import "../styles/base.css";
import "../theme";
import "../pwa";
import "./preloadArea";
import { reloadSettings } from "../../core/settings";
import { installLive2dGuard } from "../../spine/guard";
import { LAYOUT_TIME_KEY, syncSharedLayout } from "./layoutStorage";
import { installLocalCharacterPreview } from "./localCharacterPreview";
import App from "./App.vue";

// A crashed GPU/WebGL session must not take the connection with it: after a
// crash, Live2D starts disabled until the player re-enables it.
installLive2dGuard();
// Keep the viewport's own character on the unsent Position/zoom draft.
installLocalCharacterPreview();

// localStorage is keyed by scheme; the cookie mirror lets http and https share one layout.
syncSharedLayout();
window.addEventListener("focus", syncSharedLayout);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) syncSharedLayout();
});
// Another tab on this scheme saved a layout; don't overwrite it with this tab's stale state.
window.addEventListener("storage", (event) => {
  if (
    event.key === null ||
    event.key === "panelLayout" ||
    event.key === "layoutViewportPortrait" ||
    event.key === LAYOUT_TIME_KEY
  ) {
    reloadSettings();
  }
});

createApp(App).mount("#app");
