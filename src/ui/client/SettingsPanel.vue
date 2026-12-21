<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { getFavouriteCharacters, settings, setSetting, resetSettings, type SettingKey } from "../../core/settings";
import { exportLog } from "../../dom/exportLog";
import { modcall_test } from "../../dom/modCallTest";
import downloadFile from "../../services/downloadFile";
import { version } from "../../version";
import {
  voiceUi,
  joinVoiceChat,
  leaveVoiceChat,
  toggleVoice,
  toggleTalk,
  setOpenMic,
  setVoiceMuted,
  chooseDevice,
  setVoiceVolume,
} from "../../voice/voiceUI";
import { applyLayoutText, editingLayout, layoutChanged, resetLayout } from "./layout";
import { layoutFileText } from "./layoutFile";
import { sendOOC } from "../../core/commands";
import { hubFileName, hubFileText, hubImportCommand, requestHubExport } from "./hubFile";
import { state } from "../../core/state";
import queryParser from "../../utils/queryParser";
import LinkifiedText from "../components/LinkifiedText.vue";
import { clearSpineCache } from "../../spine/caching";
import { getWardrobe } from "../../core/wardrobe";
import { resetUiScales } from "./uiScale";
import {
  dressLabel,
  fetchDresslist,
  spineDataUrls,
  type DressAsset,
  type DressEntry,
} from "../../spine/shinycolors";
import type { SpineAnimation } from "../../spine/animations";
import type { SpinePreview } from "../../spine/preview";
import {
  attemptAutoLogin,
  currentServerKey,
  forgetLogin,
  getSavedLoginSummary,
  loginStatus,
  loginStyleFor,
  saveLogin,
  type LoginStyle,
  type ResolvedLoginStyle,
  type SavedLoginSummary,
} from "../../core/serverLogin";

// Bound, not a literal src: the template compiler would turn a literal into an import.
const logo = "logo-new.png";
const { serverName, connect } = queryParser();
const address = connect.replace(/^wss?:\/\//, "");
const query = ref("");

/** Each section's searchable words; a section shows when the query matches any. */
const SECTIONS: Record<string, string> = {
  audio: "audio volume music sfx sound effects blips mute",
  voice: "voice chat microphone mic push to talk ptt",
  appearance:
    "appearance theme modern classic accent colour color font dialogue chatbox courtroom 16:9 widescreen aspect inset offset pan tilt desks penalty bar hp health judge emote emotes sprite sprites page paging buttons grid limit text size scale ctrl wheel panel",
  chat: "chat callwords mention modcall sound text speed blip typing crawl letters message reveal split long queue parts limit delay",
  layout: "layout tabs tab order arrange move split edit mode resize size panels export import share json file favourite favorite favourites favorites character characters star",
  hub: "hub gm controller layout export import json share download upload file discord catbox link",
  spine: "spine live2d idolmaster shinycolors costume costumes viewer preview dress animations chibi stand",
  log: "log chat log download export transcript txt html",
  server: "server name address software version players description list leave disconnect exit",
  login: "login log in account username user password credentials sign in auth moderator",
  advanced: "advanced reset defaults",
  about: "about version credits lemmyao webao",
};
const visible = (id: string) => {
  const q = query.value.trim().toLowerCase();
  return !q || SECTIONS[id].includes(q) || q.split(/\s+/).every((w) => SECTIONS[id].includes(w));
};
const anyVisible = computed(() => Object.keys(SECTIONS).some(visible));

const FONTS: [string, string][] = [
  ["sans-serif", "Default (sans-serif)"],
  ["Igiari Cyrillic, Ace Attorney, sans-serif", "Igiari (Ace Attorney)"],
  ["Arial, sans-serif", "Arial"],
  ["Georgia, serif", "Georgia"],
  ["Times New Roman, Times, serif", "Times New Roman"],
  ["Courier New, Courier, monospace", "Courier New"],
  ["monospace", "Monospace"],
  ["Comic Sans MS, cursive", "Comic Sans"],
  ["Impact, fantasy", "Impact"],
  ["Trebuchet MS, sans-serif", "Trebuchet MS"],
  ["IM Fell English, Georgia, serif", "IM Fell English"],
  ["custom", "Custom font…"],
];

const VOLUMES = [
  { key: "musicVolume", mute: "musicMuted", label: "Music" },
  { key: "sfxVolume", mute: "sfxMuted", label: "Sound effects" },
  { key: "blipVolume", mute: "blipMuted", label: "Blips" },
] as const;

const newCallword = ref("");
function addCallword() {
  const word = newCallword.value.trim();
  if (word && !settings.callwords.some((w) => w.toLowerCase() === word.toLowerCase())) {
    setSetting("callwords", [...settings.callwords, word]);
  }
  newCallword.value = "";
}
const removeCallword = (word: string) =>
  setSetting(
    "callwords",
    settings.callwords.filter((w) => w !== word),
  );

const DEFAULT_ACCENT = "#6d8cff";

// Voice, OOC name, favorites and saved lists survive a reset, as before.
const RESET_KEYS: SettingKey[] = [
  "font", "customFont", "musicVolume", "sfxVolume", "blipVolume", "blipPitch",
  "musicMuted", "sfxMuted", "blipMuted", "callwords", "textSpeed", "splitMessages", "messageSplitLimit", "messageSplitDelay", "showname",
  "panTilt", "hideDesks", "widescreen", "showPenaltyBars", "showBackgroundPositions", "chatOffset", "disablePreanim", "emotePaging", "emotePageSize", "preanimGlow", "preanimGlowColor",
  "preanimGlowIntensity", "theme", "accent", "tabOrder", "offsetLockX", "offsetLockY",
];
const confirmReset = ref(false);
function reset() {
  resetSettings(RESET_KEYS);
  resetUiScales();
  confirmReset.value = false;
}

const layoutInput = ref<HTMLInputElement>();
const layoutNotice = ref("");
const layoutNoticeError = ref(false);
/** Off by default, so a shared layout doesn't carry the sender's favourites unless asked. */
const includeFavourites = ref(false);
/** A layout is a few hundred bytes; anything this big is not one. */
const MAX_LAYOUT_FILE = 64 * 1024;

const chooseLayoutFile = () => layoutInput.value?.click();

function exportLayout() {
  try {
    const timestamp = new Date().toISOString().replace(/[T:.]/g, "-").slice(0, 19);
    const favourites = includeFavourites.value
      ? [...getFavouriteCharacters(state.server.assetHost)]
      : undefined;
    const wardrobe = includeFavourites.value ? getWardrobe(state.server.assetHost) : undefined;
    downloadFile(layoutFileText(favourites, wardrobe), `lemmyao-layout-${timestamp}.json`, "application/json;charset=utf-8");
    layoutNotice.value = favourites !== undefined ? "Layout and favourites exported." : "Layout exported.";
    layoutNoticeError.value = false;
  } catch {
    layoutNotice.value = "Could not export the layout.";
    layoutNoticeError.value = true;
  }
}

async function importLayoutFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // Re-selecting the same file must fire change again.
  input.value = "";
  if (!file) return;
  if (file.size > MAX_LAYOUT_FILE) {
    layoutNotice.value = "That file is too large to be a layout.";
    layoutNoticeError.value = true;
    return;
  }
  try {
    const layout = applyLayoutText(await file.text());
    layoutNotice.value = layout.favouriteCharacters !== undefined ? "Layout and favourites imported." : "Layout imported.";
    layoutNoticeError.value = false;
  } catch (error) {
    layoutNotice.value = error instanceof Error ? error.message : "Could not import that layout.";
    layoutNoticeError.value = true;
  }
}

// --- Hub layout (Nyathena /hub save + /hub import) --------------------------
const hubInput = ref<HTMLInputElement>();
const hubBusy = ref(false);
const hubNotice = ref("");
const hubNoticeError = ref(false);
/** The server caps a hub config JSON at 1 MiB; anything bigger is not one. */
const MAX_HUB_FILE = 1024 * 1024;

const chooseHubFile = () => hubInput.value?.click();

async function exportHubLayout() {
  hubBusy.value = true;
  hubNotice.value = "Asking the server for your hub config…";
  hubNoticeError.value = false;
  try {
    const file = await requestHubExport();
    downloadFile(hubFileText(file), hubFileName(file), "application/json;charset=utf-8");
    const rooms = file.rooms.length;
    hubNotice.value = `Hub layout exported (${rooms} room${rooms === 1 ? "" : "s"}). Upload the file to Discord or Catbox to share it as a link.`;
  } catch (error) {
    hubNotice.value = error instanceof Error ? error.message : "Could not export the hub layout.";
    hubNoticeError.value = true;
  } finally {
    hubBusy.value = false;
  }
}

async function importHubFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // Re-selecting the same file must fire change again.
  input.value = "";
  if (!file) return;
  if (file.size > MAX_HUB_FILE) {
    hubNotice.value = "That file is too large to be a hub layout.";
    hubNoticeError.value = true;
    return;
  }
  try {
    sendOOC(hubImportCommand(await file.text()));
    hubNotice.value = "Hub config sent to the server — watch OOC for the result.";
    hubNoticeError.value = false;
  } catch (error) {
    hubNotice.value = error instanceof Error ? error.message : "Could not import that hub layout.";
    hubNoticeError.value = true;
  }
}

const micOn = computed(() => voiceUi.joined && !voiceUi.listenOnly);
const voiceStatus = computed(() => {
  if (voiceUi.error) return voiceUi.error;
  if (micOn.value) return voiceUi.pttOnly && !voiceUi.openMic ? "Microphone on: tap to talk or hold V." : "Microphone on: open mic.";
  if (voiceUi.joined) return voiceUi.muted ? "Listening, with voice audio muted." : "Listening. Turn on your microphone to talk.";
  return "Joining voice…";
});

const checkbox = (key: SettingKey) => ({
  checked: settings[key] as boolean,
  onChange: (e: Event) => setSetting(key, (e.target as HTMLInputElement).checked as never),
});

/** Keeps the text-speed box usable: empty or junk restores the default, the codec caps the range. */
function setTextSpeed(event: Event) {
  const input = event.target as HTMLInputElement;
  const parsed = Math.round(Number(input.value));
  setSetting("textSpeed", input.value.trim() !== "" && Number.isFinite(parsed) ? parsed : 60);
  input.value = String(settings.textSpeed);
}

/** Keeps the page-size box usable: empty or junk restores the default, the codec caps the range. */
function setEmotePageSize(event: Event) {
  const input = event.target as HTMLInputElement;
  const parsed = Math.round(Number(input.value));
  setSetting("emotePageSize", input.value.trim() !== "" && Number.isFinite(parsed) ? parsed : 20);
  input.value = String(settings.emotePageSize);
}

// --- Login (per server) -----------------------------------------------------

const loginHost = computed(() => {
  // Recompute when a reconnect replaces the connection or the server identifies itself.
  void state.connection.status;
  void state.server.software;
  return currentServerKey();
});
const savedLogin = ref<SavedLoginSummary | null>(null);
const editingLogin = ref(false);
const loginUsername = ref("");
const loginPassword = ref("");
const loginStyle = ref<LoginStyle>("auto");
const loginNotice = ref("");
const loginNoticeError = ref(false);
const detectedLoginStyle = computed(() => loginStyleFor(state.server.software));

watch(
  loginHost,
  (host) => {
    savedLogin.value = host ? getSavedLoginSummary(host) : null;
    editingLogin.value = false;
    loginUsername.value = "";
    loginPassword.value = "";
    loginNotice.value = "";
    loginNoticeError.value = false;
  },
  { immediate: true },
);

const STYLE_LABELS: Record<ResolvedLoginStyle, string> = {
  athena: "Username + password (/login username password)",
  kfo: "Password only (/login password)",
  akashi: "Prompted (/login, then username password)",
};

function styleLabel(style: LoginStyle) {
  if (style !== "auto") return STYLE_LABELS[style];
  return detectedLoginStyle.value
    ? `Automatic (${STYLE_LABELS[detectedLoginStyle.value]})`
    : "Automatic (unrecognised server: no auto-login)";
}

const loginStatusText = computed(() => {
  if (state.self.moderator && loginStatus.state !== "failed") return "Logged in (moderator).";
  if (loginStatus.detail) return loginStatus.detail;
  switch (loginStatus.state) {
    case "success":
      return "Logged in.";
    case "sent":
      return "Login sent; waiting for the server.";
    case "attempting":
      return "Logging in…";
    case "failed":
      return "Login failed.";
    default:
      return savedLogin.value
        ? "Saved. It will be sent when you join this server."
        : "No login saved for this server.";
  }
});

function setLoginStyle(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  loginStyle.value = value === "athena" || value === "kfo" || value === "akashi" ? value : "auto";
}

function startLoginEdit() {
  editingLogin.value = true;
  loginUsername.value = "";
  loginPassword.value = "";
  loginStyle.value = savedLogin.value?.style ?? "auto";
  loginNotice.value = "";
  loginNoticeError.value = false;
}

function cancelLoginEdit() {
  editingLogin.value = false;
  loginUsername.value = "";
  loginPassword.value = "";
  loginNotice.value = "";
  loginNoticeError.value = false;
}

function saveServerLogin() {
  const host = loginHost.value;
  if (!host || !loginPassword.value) return;
  const saved = saveLogin(host, {
    username: loginUsername.value,
    password: loginPassword.value,
    style: loginStyle.value,
  });
  if (!saved) {
    loginNotice.value = "Could not save the login in this browser. Private browsing may block storage.";
    loginNoticeError.value = true;
    return;
  }
  editingLogin.value = false;
  loginUsername.value = "";
  loginPassword.value = "";
  savedLogin.value = getSavedLoginSummary(host);
  loginNotice.value = `Saved for ${host}. It is hidden as *** from now on.`;
  loginNoticeError.value = false;
  if (state.connection.status === "joined") attemptAutoLogin();
}

function forgetServerLogin() {
  const host = loginHost.value;
  if (!host) return;
  const removed = forgetLogin(host);
  savedLogin.value = getSavedLoginSummary(host);
  editingLogin.value = false;
  loginNotice.value = removed
    ? `Removed the saved login for ${host}.`
    : "Could not remove the saved login from this browser.";
  loginNoticeError.value = !removed;
}

function logInNow() {
  attemptAutoLogin();
}

// --- Spine viewer (ShinyColors costumes) -----------------------------------
// Everything heavy here (PIXI + pixi-spine + the costume files) only loads
// when a costume is actually picked; the dress list itself is cached too.
const spineIdolId = ref("");
const spineBusy = ref(false);
const spineStatus = ref("");
const spineError = ref(false);
const spineCostumes = ref<DressEntry[]>([]);
const spineSelected = ref("");
const spineAnimations = ref<SpineAnimation[]>([]);
const spineChecked = ref<string[]>([]);
const spineCanvas = ref<HTMLCanvasElement>();
let spinePreview: SpinePreview | null = null;
/** Guards against an old costume finishing after a newer pick. */
let spineGeneration = 0;

const spineStatusClass = computed(() => (spineError.value ? "danger-text" : "muted"));

async function loadSpineDresslist() {
  const idol = spineIdolId.value.trim();
  if (!idol) {
    spineStatus.value = "Enter a ShinyColors idol ID first, e.g. 26.";
    spineError.value = true;
    return;
  }
  spineBusy.value = true;
  spineStatus.value = "Loading the dress list…";
  spineError.value = false;
  try {
    const entries = await fetchDresslist(idol);
    spineCostumes.value = entries;
    spineStatus.value = entries.length
      ? `${entries.length} costumes. Pick one to preview it.`
      : "That idol ID has no costumes.";
  } catch (error) {
    spineCostumes.value = [];
    spineStatus.value = error instanceof Error ? error.message : "Could not load the dress list.";
    spineError.value = true;
  } finally {
    spineBusy.value = false;
  }
}

async function selectSpineCostume(asset: DressAsset) {
  const generation = ++spineGeneration;
  spineSelected.value = asset.path;
  spineBusy.value = true;
  spineStatus.value = "Loading the costume… (the first time it downloads the files)";
  spineError.value = false;
  await nextTick();
  try {
    const { SpinePreview: Preview } = await import("../../spine/preview");
    if (!spineCanvas.value) throw new Error("The preview canvas is missing.");
    spinePreview ??= new Preview();
    const result = await spinePreview.show(spineCanvas.value, spineDataUrls(asset.path));
    if (generation !== spineGeneration) return;
    spineAnimations.value = result.animations;
    spineChecked.value = result.checked;
    spineStatus.value = `Spine ${result.version || "skeleton"} · ${result.animations.length} animations. Files cached locally.`;
  } catch (error) {
    if (generation !== spineGeneration) return;
    spineAnimations.value = [];
    spineChecked.value = [];
    spineStatus.value = error instanceof Error ? error.message : "Could not load that costume.";
    spineError.value = true;
  } finally {
    if (generation === spineGeneration) spineBusy.value = false;
  }
}

function toggleSpineAnimation(name: string, on: boolean) {
  spinePreview?.toggle(name, on);
  spineChecked.value = on
    ? [...new Set([...spineChecked.value, name])]
    : spineChecked.value.filter((checked) => checked !== name);
}

async function clearSpineFiles() {
  spineGeneration++;
  spinePreview?.destroy();
  spinePreview = null;
  spineAnimations.value = [];
  spineChecked.value = [];
  spineSelected.value = "";
  await clearSpineCache();
  spineStatus.value = "Spine cache cleared. The next costume starts from a fresh download.";
  spineError.value = false;
}

const resizeSpinePreview = () => {
  const canvas = spineCanvas.value;
  if (canvas) spinePreview?.resize(canvas.clientWidth, canvas.clientHeight);
};
window.addEventListener("resize", resizeSpinePreview);
onBeforeUnmount(() => {
  spineGeneration++;
  spinePreview?.destroy();
  spinePreview = null;
  window.removeEventListener("resize", resizeSpinePreview);
});
</script>

<template>
  <div class="settings">
    <input v-model="query" class="input" type="search" placeholder="Search settings…" aria-label="Search settings" />
    <p v-if="!anyVisible" class="empty">No settings match.</p>

    <section v-show="visible('audio')" class="section">
      <h3>Audio</h3>
      <div v-for="v in VOLUMES" :key="v.key" class="volume">
        <label class="field">
          <span class="field-label">{{ v.label }} <span class="value">{{ Math.round(settings[v.key] * 100) }}%</span></span>
          <input
            class="range"
            type="range"
            min="0"
            max="1"
            step="0.01"
            :value="settings[v.key]"
            @input="setSetting(v.key, Number(($event.target as HTMLInputElement).value))"
          />
        </label>
        <label class="check"><input type="checkbox" v-bind="checkbox(v.mute)" /> Mute</label>
      </div>
    </section>

    <section v-show="visible('appearance')" class="section">
      <h3>Appearance</h3>
      <div class="grid">
        <label class="field">
          <span class="field-label">Theme</span>
          <select
            class="input"
            :value="settings.theme === 'classic' ? 'classic' : 'modern'"
            @change="setSetting('theme', ($event.target as HTMLSelectElement).value)"
          >
            <option value="modern">Modern</option>
            <option value="classic">Classic</option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">Accent color</span>
          <span class="inline">
            <input
              class="color"
              type="color"
              :value="settings.accent || DEFAULT_ACCENT"
              @input="setSetting('accent', ($event.target as HTMLInputElement).value)"
            />
            <button class="link-btn" :disabled="!settings.accent" @click="setSetting('accent', '')">Default</button>
          </span>
        </label>
        <label class="field">
          <span class="field-label">Default chatbox font</span>
          <select class="input" :value="settings.font" @change="setSetting('font', ($event.target as HTMLSelectElement).value)">
            <option v-for="[value, label] in FONTS" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label v-if="settings.font === 'custom'" class="field">
          <span class="field-label">Custom font name</span>
          <input
            class="input"
            :value="settings.customFont"
            placeholder="e.g. Verdana"
            @change="setSetting('customFont', ($event.target as HTMLInputElement).value)"
          />
        </label>
      </div>
      <div class="checks">
        <label class="check"><input type="checkbox" v-bind="checkbox('widescreen')" /> 16:9 viewport</label>
        <label class="check"><input type="checkbox" v-bind="checkbox('panTilt')" /> Pan between positions</label>
        <label class="check"><input type="checkbox" v-bind="checkbox('hideDesks')" /> Hide desks</label>
        <label class="check"><input type="checkbox" v-bind="checkbox('showPenaltyBars')" /> Penalty bars</label>
        <label class="check" title="Show emote buttons in pages; useful for characters with huge sprite sets.">
          <input type="checkbox" v-bind="checkbox('emotePaging')" /> Page emote buttons
        </label>
      </div>
      <label v-if="settings.emotePaging" class="field narrow page-size">
        <span class="field-label">Emote buttons per page</span>
        <input
          class="input"
          type="number"
          min="1"
          max="100"
          step="1"
          :value="settings.emotePageSize"
          @change="setEmotePageSize"
        />
      </label>
      <div class="panel-size" data-ui-scale-help>
        <div class="inline">
          <span class="field-label">Panel text and UI size</span>
          <button class="btn" type="button" @click="resetUiScales">Reset panel sizes</button>
        </div>
        <p class="muted">
          Hold Ctrl (or Cmd) and scroll over a panel to make its text and controls bigger or smaller. Each panel keeps
          its own size, and the IC chat text has one of its own.
        </p>
      </div>
      <label v-if="settings.widescreen" class="field narrow">
        <span class="field-label">Chatbox inset <span class="value">{{ settings.chatOffset }}%</span></span>
        <input
          class="range"
          type="range"
          min="0"
          max="100"
          step="1"
          :value="settings.chatOffset"
          @input="setSetting('chatOffset', Number(($event.target as HTMLInputElement).value))"
        />
      </label>
    </section>

    <section v-show="visible('layout')" class="section">
      <h3>Layout</h3>
      <div class="buttons">
        <label class="check"><input v-model="editingLayout" type="checkbox" /> Edit mode</label>
        <button class="btn" :disabled="!layoutChanged()" @click="resetLayout">Reset layout</button>
      </div>
      <div class="buttons">
        <button class="btn" @click="exportLayout">Export layout</button>
        <button class="btn" @click="chooseLayoutFile">Import layout</button>
        <input
          ref="layoutInput"
          class="layout-file"
          type="file"
          accept="application/json,.json"
          aria-label="Choose a layout JSON file"
          @change="importLayoutFile"
        />
      </div>
      <label class="check">
        <input v-model="includeFavourites" type="checkbox" />
        Include favourite characters
      </label>
      <p class="muted">
        Export your layout as a JSON file, or import someone else's. Importing replaces your current layout. Tick the box
        to include your favourited characters and wardrobe folders; a file that has them replaces your favourites and
        wardrobe on import.
      </p>
      <p v-if="layoutNotice" :class="layoutNoticeError ? 'danger-text' : 'muted'" role="status" data-layout-status>
        {{ layoutNotice }}
      </p>
      <p v-if="editingLayout" class="muted">
        Drag the knobs on the seams to resize. Drag a tab onto another tab bar to move it, onto the edge of a panel to
        split it, or onto the edge of the screen for a full-height or full-width panel (in landscape).
      </p>
    </section>

    <section v-show="visible('hub')" class="section">
      <h3>Hub layout</h3>
      <div class="buttons">
        <button class="btn" :disabled="hubBusy || state.connection.status !== 'joined'" @click="exportHubLayout">
          Export hub layout
        </button>
        <button class="btn" :disabled="hubBusy || state.connection.status !== 'joined'" @click="chooseHubFile">
          Import hub layout
        </button>
        <input
          ref="hubInput"
          class="layout-file"
          type="file"
          accept="application/json,.json"
          aria-label="Choose a hub layout JSON file"
          @change="importHubFile"
        />
      </div>
      <p class="muted">
        Export asks the server for your hub's config and saves it as a .json file — stand in your hub as its GM, or be a
        moderator. Import sends a .json file to the server with <code>/hub import</code> and rebuilds the hub you manage.
        For a hub too big to paste in chat, upload the file to Discord or Catbox and run
        <code>/hub import &lt;link&gt;</code> in OOC.
      </p>
      <p v-if="hubNotice" :class="hubNoticeError ? 'danger-text' : 'muted'" role="status" data-hub-status>
        {{ hubNotice }}
      </p>
    </section>

    <section v-show="visible('voice')" class="section">
      <h3>Voice chat</h3>
      <p v-if="!voiceUi.available" class="muted">This server doesn't have voice chat.</p>
      <template v-else-if="!voiceUi.joined">
        <p class="muted">This server has voice chat. You're not in it.</p>
        <div><button class="btn btn-primary" :disabled="voiceUi.busy" @click="joinVoiceChat">Join voice chat</button></div>
      </template>
      <template v-else>
        <p class="muted" role="status">{{ voiceStatus }}</p>
        <div class="buttons">
          <button class="btn" :class="{ 'btn-primary': !micOn }" :disabled="voiceUi.busy" @click="toggleVoice">
            {{ micOn ? "Turn off microphone" : "Turn on microphone" }}
          </button>
          <button
            v-if="micOn && voiceUi.pttOnly && !voiceUi.openMic"
            class="btn"
            :class="{ talking: voiceUi.talking }"
            :aria-pressed="voiceUi.talking"
            @click="toggleTalk"
          >
            {{ voiceUi.talking ? "Stop talking" : "Tap to talk" }}
          </button>
          <button class="btn" @click="leaveVoiceChat">Leave voice chat</button>
        </div>
        <div class="checks">
          <label class="check">
            <input type="checkbox" :checked="voiceUi.muted" @change="setVoiceMuted(($event.target as HTMLInputElement).checked)" />
            Mute voice chat
          </label>
          <label class="check" title="Transmit whenever the microphone is on, without push to talk.">
            <input type="checkbox" :checked="voiceUi.openMic" @change="setOpenMic(($event.target as HTMLInputElement).checked)" />
            Always transmit
          </label>
        </div>
        <div class="grid">
          <label class="field">
            <span class="field-label">Microphone</span>
            <select class="input" :value="voiceUi.device" @change="chooseDevice(($event.target as HTMLSelectElement).value)">
              <option value="">Default</option>
              <option v-for="d in voiceUi.devices" :key="d.id" :value="d.id">{{ d.label }}</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Voice volume <span class="value">{{ Math.round(voiceUi.volume * 100) }}%</span></span>
            <input
              class="range"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="voiceUi.volume"
              @input="setVoiceVolume(Number(($event.target as HTMLInputElement).value))"
            />
          </label>
        </div>
        <p class="muted">
          Speaking: {{ voiceUi.speakers.length ? voiceUi.speakers.map((sp) => sp.label).join(", ") : "nobody" }}
        </p>
      </template>
    </section>

    <section v-show="visible('chat')" class="section">
      <h3>Chat</h3>
      <div class="field narrow">
        <span id="text-speed-label" class="field-label">
          Text speed <span class="value">{{ settings.textSpeed }} ms/letter</span>
        </span>
        <span class="inline">
          <input
            class="range speed-range"
            type="range"
            min="5"
            max="100"
            step="1"
            :value="settings.textSpeed"
            aria-labelledby="text-speed-label"
            @input="setSetting('textSpeed', Number(($event.target as HTMLInputElement).value))"
          />
          <input
            class="input speed-number"
            type="number"
            min="5"
            max="100"
            step="1"
            :value="settings.textSpeed"
            aria-label="Text speed in milliseconds per letter"
            title="Type an exact delay, 5–100 ms per letter"
            @change="setTextSpeed"
          />
        </span>
      </div>
      <p class="muted">Delay between letters and blips. Lower is faster; changing it applies to the next IC message.</p>
      <div class="field narrow split-setting">
        <label class="check">
          <input type="checkbox" v-bind="checkbox('splitMessages')" />
          Split long IC messages
        </label>
        <p class="muted">
          Messages longer than the limit are sent as a few parts in order. The first part keeps your shout, evidence,
          sound and effect; later parts just continue the text.
        </p>
      </div>
      <div v-if="settings.splitMessages" class="grid split-options">
        <label class="field">
          <span class="field-label">
            Characters per part <span class="value">{{ settings.messageSplitLimit }}</span>
          </span>
          <input
            class="range"
            type="range"
            min="50"
            max="250"
            step="1"
            :value="settings.messageSplitLimit"
            aria-label="Characters per message part"
            @input="setSetting('messageSplitLimit', Number(($event.target as HTMLInputElement).value))"
          />
        </label>
        <label class="field">
          <span class="field-label">
            Delay between parts <span class="value">{{ settings.messageSplitDelay }} s</span>
          </span>
          <input
            class="range"
            type="range"
            min="1"
            max="10"
            step="1"
            :value="settings.messageSplitDelay"
            aria-label="Seconds between message parts"
            @input="setSetting('messageSplitDelay', Number(($event.target as HTMLInputElement).value))"
          />
        </label>
      </div>
      <span class="field-label">Callwords: a sound plays when an IC message contains one</span>
      <ul v-if="settings.callwords.length" class="word-list">
        <li v-for="word in settings.callwords" :key="word">
          <span>{{ word }}</span>
          <button class="link-btn danger-text" :aria-label="`Remove ${word}`" @click="removeCallword(word)">Remove</button>
        </li>
      </ul>
      <p v-else class="muted">No callwords yet.</p>
      <form class="add-callword" @submit.prevent="addCallword">
        <input v-model="newCallword" class="input" placeholder="e.g. your name" aria-label="New callword" />
        <button class="btn" type="submit" :disabled="!newCallword.trim()">Add callword</button>
      </form>
      <div><button class="btn" @click="modcall_test">Test mod call sound</button></div>
    </section>

    <section v-show="visible('spine')" class="section">
      <h3>Spine viewer</h3>
      <p class="muted">
        Preview ShinyColors costume spines (data.json + data.atlas + data.png from the ShinyColors
        database). The files are cached locally after the first load, so the host is only asked
        once per costume. Nothing here loads until you pick a costume.
      </p>
      <div class="inline">
        <input
          v-model="spineIdolId"
          class="input"
          inputmode="numeric"
          placeholder="Idol ID, e.g. 26"
          aria-label="ShinyColors idol ID"
          data-spine-idol
        />
        <button class="btn" :disabled="spineBusy" data-spine-load @click="loadSpineDresslist">Load</button>
        <button class="btn" :disabled="spineBusy" data-spine-clear @click="clearSpineFiles">Clear cache</button>
      </div>
      <p v-if="spineStatus" :class="spineStatusClass" role="status" data-spine-status>{{ spineStatus }}</p>
      <div v-if="spineCostumes.length" class="spine-costumes">
        <div v-for="entry in spineCostumes" :key="entry.enzaId + entry.dressName" class="spine-dress">
          <span class="field-label">{{ entry.dressName }}</span>
          <div class="buttons">
            <button
              v-for="asset in entry.assets"
              :key="asset.path"
              class="btn"
              :class="{ 'btn-primary': spineSelected === asset.path }"
              :data-spine-costume="asset.type"
              @click="selectSpineCostume(asset)"
            >
              {{ dressLabel(asset.type) }}
            </button>
          </div>
        </div>
      </div>
      <div v-if="spineSelected" class="spine-preview" data-spine-preview>
        <canvas ref="spineCanvas" class="spine-canvas" aria-label="Spine costume preview"></canvas>
        <div v-if="spineAnimations.length" class="checks" data-spine-animations>
          <label v-for="animation in spineAnimations" :key="animation.name" class="check">
            <input
              type="checkbox"
              :checked="spineChecked.includes(animation.name)"
              @change="toggleSpineAnimation(animation.name, ($event.target as HTMLInputElement).checked)"
            />
            {{ animation.name }}
          </label>
        </div>
      </div>
    </section>

    <section v-show="visible('server')" class="section">
      <h3>Server</h3>
      <dl class="info">
        <dt>Name</dt>
        <dd>{{ serverName }}</dd>
        <template v-if="address">
          <dt>Address</dt>
          <dd>{{ address }}</dd>
        </template>
        <template v-if="state.server.software">
          <dt>Software</dt>
          <dd>{{ state.server.software }} {{ state.server.version }}</dd>
        </template>
        <template v-if="state.server.maxPlayers">
          <dt>Players</dt>
          <dd>{{ state.server.playerCount }} / {{ state.server.maxPlayers }}</dd>
        </template>
      </dl>
      <p v-if="state.server.description" class="description"><LinkifiedText :text="state.server.description" /></p>
      <div><a class="btn" href="index.html">Back to server list</a></div>
    </section>

    <section v-show="visible('login')" class="section">
      <h3>Login</h3>
      <template v-if="loginHost">
        <dl class="info">
          <dt>Server</dt>
          <dd>{{ loginHost }}</dd>
          <template v-if="state.server.software">
            <dt>Software</dt>
            <dd>{{ state.server.software }} {{ state.server.version }}</dd>
          </template>
          <dt>Status</dt>
          <dd data-login-status>{{ loginStatusText }}</dd>
        </dl>

        <p class="login-warning">
          <strong>This login is for one server only:</strong> it belongs to <code>{{ loginHost }}</code> and
          is sent automatically every time you join <em>this</em> server (including reconnects). It is stored
          in this browser's <code>localStorage</code> under <code>serverLogins</code>, keyed by that exact
          address. Every other server has its own separate record, and this login is <strong>never sent to
          a server you didn't save it for</strong>. It is <strong>not encrypted</strong>: anyone with access
          to this browser profile, and any script running on this page, can read it. The server may also log
          the login command. Use a unique password, avoid shared or public computers, and press
          <strong>Forget</strong> here (or clear this site's data) if you think the browser has been
          compromised. Only pick a login style you know the server supports: a server that doesn't recognise
          <code>/login</code> may show the command as normal chat.
        </p>

        <template v-if="savedLogin && !editingLogin">
          <dl class="info" data-login-saved>
            <dt>Username</dt>
            <dd>***</dd>
            <dt>Password</dt>
            <dd>***</dd>
            <dt>Login style</dt>
            <dd>{{ styleLabel(savedLogin.style) }}</dd>
          </dl>
          <div class="buttons">
            <button class="btn" @click="startLoginEdit">Change</button>
            <button class="btn danger" @click="forgetServerLogin">Forget</button>
            <button class="btn" :disabled="state.connection.status !== 'joined'" @click="logInNow">
              Log in now
            </button>
          </div>
          <p class="muted">
            Saved details are never displayed again; a saved login shows as ***. This record belongs only to
            <code>{{ loginHost }}</code>: it is sent there automatically on join and is never sent to any
            other server.
          </p>
        </template>

        <form v-else class="login-form" @submit.prevent="saveServerLogin">
          <label class="field">
            <span class="field-label">Username</span>
            <input
              v-model="loginUsername"
              class="input"
              type="text"
              autocomplete="off"
              placeholder="Account username, if the server uses one"
            />
          </label>
          <label class="field">
            <span class="field-label">Password</span>
            <input
              v-model="loginPassword"
              class="input"
              type="password"
              autocomplete="new-password"
              placeholder="Account or moderator password"
            />
          </label>
          <label class="field">
            <span class="field-label">Login style</span>
            <select class="input" :value="loginStyle" @change="setLoginStyle">
              <option value="auto">Automatic (detect from server software)</option>
              <option value="athena">Username + password (/login username password)</option>
              <option value="kfo">Password only (/login password)</option>
              <option value="akashi">Prompted (Akashi: /login, then username password)</option>
            </select>
          </label>
          <p v-if="loginStyle === 'auto' && !detectedLoginStyle" class="muted">
            This server didn't identify as Akashi, Athena/Nyathena or KFO-Server. Automatic login sends
            nothing here until you pick a login style.
          </p>
          <p class="muted">
            Some servers use accounts for moderator tools, others for saved characters and perks. The login
            is saved separately for <code>{{ loginHost }}</code> and is never sent to another server. It is
            never shown again.
          </p>
          <div class="buttons">
            <button class="btn btn-primary" type="submit" :disabled="!loginPassword">Save login</button>
            <button v-if="savedLogin" class="btn" type="button" @click="cancelLoginEdit">Cancel</button>
          </div>
        </form>

        <p
          v-if="loginNotice"
          :class="loginNoticeError ? 'danger-text' : 'muted'"
          role="status"
          data-login-notice
        >
          {{ loginNotice }}
        </p>
      </template>
      <p v-else class="muted">Join a server to set up its login.</p>
    </section>

    <section v-show="visible('log')" class="section">
      <h3>Chat log</h3>
      <div class="buttons">
        <button class="btn" @click="exportLog('txt')">Download as text</button>
        <button class="btn" @click="exportLog('html')">Download as HTML</button>
      </div>
    </section>

    <section v-show="visible('advanced')" class="section">
      <h3>Advanced</h3>
      <div class="buttons">
        <button v-if="!confirmReset" class="btn danger" @click="confirmReset = true">Reset settings</button>
        <template v-else>
          <button class="btn danger" @click="reset">Reset to defaults</button>
          <button class="btn" @click="confirmReset = false">Cancel</button>
        </template>
      </div>
    </section>

    <section v-show="visible('about')" class="section about">
      <h3>About</h3>
      <div class="about-head">
        <img :src="logo" alt="" width="48" height="48" />
        <div>
          <strong>LemmyAO</strong>
          <div class="muted">version {{ version }}</div>
        </div>
      </div>
      <p>
        <strong>LemmyAO</strong> is the official
        <a href="https://github.com/SyntaxNyah/LemmyAO">Skrapegropen webAO fork</a>,
        maintained by <a href="https://github.com/SyntaxNyah">@SyntaxNyah</a>.
      </p>
      <p>
        This fork is dedicated to <strong>Lemmy</strong> — the single biggest reason
        any of this exists. Without them, there would have been no motivation to keep
        maintaining the Nyathena server fork, no drive to continue this webAO fork,
        and none of the new features that have been added along the way. Skrapegropen
        as a community wouldn't have grown the way it did without their presence —
        they brought people in, kept things lively, and made the whole trashpit worth
        caring about. They were, and remain, the main inspiration behind wanting to
        keep it all alive and worth playing on. This one's for you. 🐀
      </p>
      <p>
        <strong>A note on this fork:</strong> LemmyAO is <em>not</em> intended to
        replace or compete with the upstream
        <a href="https://github.com/AttorneyOnline/webAO">webAO</a> client. It is
        purely a community fork maintained for Skrapegropen. All the hard work that
        makes this possible belongs to the original developers — we are just building
        on top of what they created.
      </p>
      <p>
        Special thanks to <a href="https://github.com/OmniTroid">@OmniTroid</a>
        for their help with the preview feature, contributions to the client, and
        support for Skrapegropen.
      </p>
      <p>Massive credit and gratitude to the people who built webAO from the ground up:</p>
      <ul>
        <li><a href="https://github.com/stonedDiscord">@stonedDiscord</a> — original creator of webAO</li>
        <li><a href="https://github.com/oldmud0">@oldmud0</a> — major refactor and fixes</li>
        <li><a href="https://github.com/qubrick">Qubrick</a> — fixes and improvements</li>
        <li>Aleks — first webAO proof of concept</li>
      </ul>
      <p>
        <a href="https://github.com/AttorneyOnline/webAO">Upstream webAO on GitHub</a> ·
        <a href="styles/igiari/readme.txt">Igiari font by Caveras</a>
      </p>
    </section>
  </div>
</template>

<style scoped>
.settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 10px 12px 0;
}

/* Padding is lost when the content overflows the panel, so leave room with a spacer. */
.settings::after {
  content: "";
  flex: none;
  height: max(18px, env(safe-area-inset-bottom));
}

.empty {
  margin: 16px 0;
  color: var(--text-muted);
  text-align: center;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}

h3 {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field.narrow {
  max-width: 420px;
}

.panel-size {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 520px;
}

.panel-size p {
  margin: 0;
  font-size: 12px;
}

.page-size {
  max-width: 160px;
}

.speed-range {
  flex: 1;
  min-width: 120px;
}

.speed-number {
  width: 76px;
  min-height: 36px;
  padding: 0 8px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.field-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.value {
  margin-left: 4px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.volume {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  max-width: 480px;
}

.volume .field {
  flex: 1;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 10px;
}

.inline {
  display: flex;
  align-items: center;
  gap: 8px;
}

.color {
  width: 48px;
  height: 36px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  cursor: pointer;
}

.link-btn {
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.link-btn:disabled {
  color: var(--text-muted);
  cursor: default;
}

.checks,
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.layout-file {
  display: none;
}

.word-list {
  max-width: 420px;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}

.word-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 0 4px 0 12px;
  overflow-wrap: anywhere;
}

.word-list li + li {
  border-top: 1px solid var(--border);
}

.spine-costumes {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 40vh;
  overflow-y: auto;
  padding-right: 4px;
}

.spine-dress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.spine-preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.spine-canvas {
  display: block;
  width: 100%;
  height: 320px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: radial-gradient(circle at 50% 35%, #1b2030, #0d1016 70%);
}

.danger-text {
  color: var(--danger);
}

.add-callword {
  display: flex;
  gap: 6px;
  max-width: 420px;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 420px;
}

.login-warning {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warn) 10%, transparent);
  line-height: 1.5;
}

.login-warning code {
  font-size: 12px;
}

.danger {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  color: var(--danger);
}

.about p,
.about ul {
  margin: 0;
  line-height: 1.5;
}

.about ul {
  padding-left: 20px;
}

.about-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.info {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  margin: 0;
  font-size: 14px;
}

.info dt {
  color: var(--text-muted);
}

.info dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.description {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.talking {
  border-color: var(--danger);
  background: var(--danger);
  color: #fff;
}
</style>
