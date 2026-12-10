# Spine characters

LemmyAO can render 2D skeletal (Spine) characters instead of sprite sets.
Characters are drawn with [pixi-spine](https://github.com/pixijs-userland/spine)
on a PIXI canvas that replaces the sprite `<img>` in the courtroom, and the
runtime is **only downloaded when a spine character actually speaks** — 2D
sessions never pay for it.

The pipeline is separate from the Babylon/MMD one (see [MMD.md](MMD.md)):
a `model` ending in `.json` is a spine skeleton, `.pmx` stays MMD.

## Making a character

A spine character is a normal AO character folder plus three files:

```
characters/luca/
  char.ini
  data.json    ← the skeleton (Spine JSON export)
  data.atlas   ← the atlas (same stem as the JSON)
  data.png     ← the atlas page texture (name it whatever the atlas lists)
  (a)normal.png …  ← sprites still needed for the character select icon,
                     pair partners and other players who don't run spine
```

Export from Spine as **JSON** (not binary `.skel`). Versions 3.6 through 4.1
are supported; 4.2+ is not yet. Multi-page atlases work — every page listed
in `data.atlas` is fetched relative to the atlas file.

Declare it in `char.ini`:

```ini
[Options]
name = Luca
showname = Luca
side = def
blips = female
model = data.json
```

### How animations map

| What | Where it comes from |
| --- | --- |
| Emote loop | The emote's `anim` name, e.g. `anim = normal` → animation `normal`. Falls back to `wait`, then the first animation. |
| Preanim | The emote's `preanim` name, played once. Its authored duration becomes the delay before talking starts. Only an exact match counts — a missing preanim is simply skipped. |
| Talking | The first animation named `talk`, `talking`, `lip_wait` or `mouth`, looped on a second track while the text types. No such animation → the emote loop just keeps playing. |
| Skin | `normal` if the skeleton has it, else `default`, else the first skin. |

Names are matched case-insensitively (`Lip_Wait` = `lip_wait`), and legacy
stems with an extension (`normal.png`) are reduced to their stem first.

### Block-format example

The block format gives every emote its own file names:

```ini
[emote normal]
anim = wait
[emote smile]
anim = smile1
preanim = arm_down
```

With the sample ShinyColors-style skeletons that ships `wait`, `smile1`,
`arm_down`, `lip_wait`, the first emote loops `wait`, the second plays
`arm_down` once and then loops `smile1`; both get the `lip_wait` talking
layer.

### Assets and CORS

The skeleton, atlas and textures are read with `fetch`, so the asset host
must allow cross-origin reads for the client's origin (same requirement as
MMD models and APNG preanims). Sprites are loaded as images and are more
forgiving.

## The Live2D tab (streamed ShinyColors costumes)

Characters work two ways, and both stay supported:

1. **Self-hosted files** — `model = data.json` with `data.json`/`data.atlas`/
   the texture in the character folder (see above). Nothing leaves your host.
2. **Streamed from the ShinyColors database** — the client resolves the
   costume through the dress-list API (cached) and streams the files through
   the same `/shinycolors/` proxy:

```ini
[Options]
; the exact costume (enza ID):
model = shinycolors:1040260010

; …or the idol's first stand costume:
; model = shinycolors:26

; …or a costume folder directly (no dress-list call):
; model = shinycolors:spine/idols/stand_costume/1040260010/
```

For a streamed character the sprite emote grid is replaced by a note
pointing at the **Live2D tab** (next to Chatlog). The flow there:

1. pick an idol from the menu — shown as `nick/name` (e.g. `luca/斑鳩ルカ`,
   from `/spine/idollist`; translated names aren't in the API yet). When the
   joined character's name matches an idol's nickname (or its char.ini model
   points at one), the idol is preselected and her costumes load
   automatically — selecting a character lands you straight on her costume
   list,
2. pick a costume — the exact variant folder is what plays everywhere, even
   when several variants (`stand` vs `stand_costume`) share a costume ID,
3. pick **one body animation** (`wait`, `smile1`, …) and optionally **one
   overlay per category** — `face_*`, `eye_*` and `lip_*` are separate radio
   groups; they merge cleanly with the body,
4. the preview follows your picks — including the **Zoom** slider/number
   (50–999%, default 100%); `wait` stays the idle state. Picking another
   costume resets the zoom to 100%. The preview is the IC stage at a smaller
   size: it uses the shell's aspect ratio and the same chatbox-top floor
   pivot. **Drag** to change the sent **Position** offset, **scroll** or
   **pinch** to change the sent **Zoom**; the readout shows `X%, Y% · N%`, and
   double-click or **Reset position & zoom** clears the offset and restores
   100%, and **Lock offset & zoom** pins the preview so a stray drag or wheel
   cannot move it. Body and overlay picks use the same track layout as IC — body
   on track 0, one overlay per category above it — so the preview never stacks
   competing body animations.

Body clips that carry the ShinyColors `loop_start` event follow the sender's
**Preanim** checkbox in the IC options: ticked, the intro plays and the clip
then keeps looping from the loop point; unticked, it starts straight at the
loop point. The loop point is read from the skeleton data itself, so it works
from the very first play. Clips without the event (skill gestures) play once
and **hold their last frame** — they are meant to be seen briefly.

The choice is saved per character (in your browser) and rides in every
message's emote field as `sc:<costume path>:<body>+<overlays>`, with a
non-default zoom appended as `*<percent>` (`…:talk+lip_wait*150`, clamped to
50–999%). Every Live2D-capable client resolves that exact folder
(cache-first through the ShinyColors proxy), plays the animation mix and
frames the rig at the same zoom: zooming grows the costume about its feet
line, so the top of the slot (hats, ears) crops rather than the character
shrinking or floating. In the courtroom the zoom pivot is the **chatbox's top
edge** — the visible bottom of the stage — so the first stretch of zoom isn't
wasted behind the textbox. The canvas deliberately sits beside the character
slot rather than inside it: the IC-options **Position** pad moves that slot,
and a canvas within it would slide its own drawing edge into the character (a
hard horizontal cut). The offset is instead applied as a render pan, so the
drawing surface always covers the game window and the character moves like a
sprite. Older Live2D clients read the `*` suffix as part
of the animation name, find no match and fall back to `wait` — nothing
breaks. Clients without support only see the sprite name and show the
missing sprite ("missingno"). The buttons in the tab update the preview
immediately, and the **Exit Live2D** button at the top of the tab clears the
choice and puts the character back on normal sprites.

### Offset preview

While the Position pad or the Live2D preview is being adjusted, the viewport
shows a ghost of the character at the draft offset. For spine characters that
ghost is the actual rig — the persona costume (or the char.ini model) is loaded
into a throwaway canvas and framed exactly like the courtroom: same fit, same
chatbox-top zoom pivot, same offset pan and flip — so the zoom can be judged
before sending a message. Like the courtroom canvas, the ghost canvas always
covers the whole stage and the offset is a render pan inside it; moving the
canvas itself would slide its drawing edge into the rig and cut it (the old
"lobotomy" slice). While the ghost is visible the live rig underneath is
hidden, so two copies of the same animation cannot run at different phases or
offsets. Wheel/pinch zoom changes in the Live2D preview update the ghost live
without reloading its costume. Characters without a costume keep the 2D idle
ghost. The ghost loads nothing while Live2D rendering is disabled.

When the ghost fades, your own character in the viewport keeps the draft
offset and zoom locally, so the preview is what you see even before you send a
message. Other players still see your last sent values until the next message;
the next message carries the draft to everyone. This local view only applies
while the viewport is showing your own character.

### Disabling Live2D

The tab's **Disable Live2D** button turns rendering off for this browser
(persisted as `live2d = false`). It exists for low-end GPUs: no skeleton is
loaded and no WebGL context is created locally, while messages still carry the
persona (`sc:` payload) so every other client keeps seeing the costume. The
local view falls back to 2D sprites — a persona's `sc:` emote is shown as the
character's default emote — and the sprite grid comes back for `shinycolors:`
characters. **Enable Live2D** turns it back on immediately.

A graphics failure also disables it automatically, without dropping the
connection:

- a lost or refused WebGL context (`webglcontextlost` /
  `webglcontextcreationerror`) disables rendering live and removes the
  courtroom canvases; the client keeps running on sprites;
- a hard crash (tab killed) cannot run code, so a marker (`live2dGuard`) is
  written while Live2D is on and cleared on a normal page close. If the next
  session finds it, it starts with Live2D off and logs a notice. Turning it
  back on in the tab clears the fallback.

### Pairing

The paired character can be a persona too, without any protocol change:

- The server relays the partner's latest emote in `paired_emote`, which is
  their `sc:` payload when they have one — every viewer renders that persona.
- When the server doesn't relay one, the persona this browser saved for the
  partner's character name is used (so **you** see Live2D pairings for
  characters you've picked costumes for).
- A pair character never talks; it idles (its saved body), follows the pair
  offset as a render pan, and falls back to the sprite when neither source
  has a persona. Speaker and pair each own a canvas + PIXI app, so
  Live2D + Live2D shows both at once.

## ShinyColors costume viewer

Settings → **Spine viewer** previews any ShinyColors costume without
touching a server:

1. Enter an idol ID (e.g. `26`) and press **Load** — the dress list comes
   from `api.shinycolors.moe`.
2. Pick a costume variant (**Stand**, **Chibi**, **Stand costume**, …).
3. The viewer parses the skeleton's animation list automatically and shows a
   checkbox per animation; `wait` starts checked, exactly like
   [spine.shinycolors.moe](https://spine.shinycolors.moe/).

Every response (dress list, `data.json`, `data.atlas`, page textures) is kept
in the browser's Cache API (`lemmyao-spine-v1`), so the hosts are asked once
per costume. **Clear cache** drops everything — use it when a new costume
ships.

### Deployment: the `/shinycolors/` proxy

`cf-static.shinycolors.moe` serves the costume files **without CORS headers**,
so the client fetches them through a same-origin proxy path:

- the Vite dev server and `bun run server` proxy `/shinycolors/*` to
  `https://cf-static.shinycolors.moe/*` automatically;
- a production deployment needs the same route, e.g. for nginx:

```nginx
location /shinycolors/ {
    proxy_pass https://cf-static.shinycolors.moe/;
    proxy_set_header Host cf-static.shinycolors.moe;
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

Without the proxy the viewer reports a load error; the rest of the client is
unaffected. The dress-list API itself (`api.shinycolors.moe`) is CORS-enabled
and is called directly.

## Nikke costumes

The Live2D tab's **Nikke** source streams costumes from
[nikke-db-legacy](https://nikke-db-legacy.pages.dev/l2d/) the same way the
ShinyColors source streams its costumes:

- `GET /js/json/l2d.json` lists every costume (`{ name, id, version? }`, ~270
  entries). The host sends `Access-Control-Allow-Origin: *`, so the client
  fetches it directly — **no proxy** and no deployment changes.
- A costume is `/l2d/<id>/<id>_00.{skel,atlas,png}`; the pose variants are
  `/l2d/<id>/aim/<id>_aim_00.*` and `/l2d/<id>/cover/<id>_cover_00.*`. The PNG
  name comes from the atlas, not the folder (e.g. `c010_03` uses
  `c010_02.png`).
- Skeletons are **binary `.skel`** files, not JSON. They are parsed directly by
  pixi-spine's `SkeletonBinary`: spine **4.0.x** with the 4.0 runtime and
  **4.1.x** with the 4.1 runtime (both bundled). The version is sniffed from
  the file header; newer versions (4.2+) are rejected with a clear error. A
  JSON skeleton served under a `.skel` name is detected and parsed as JSON.
- Bodies come from the skeleton itself (`idle`, `angry`, …); `idle` is the
  loop, `talk_start` is a one-shot transition and there are no
  `face_`/`lip_` overlay clips, so the overlay rows stay hidden. Picking a
  costume stores the usual persona, and the wire payload is
  `sc:nikke/<id>/<stem>:<body>*<zoom>`.

Only the manifest and the skeleton/atlas/texture files are fetched; nothing is
vendored in this repository, and everything goes through the shared
`lemmyao-spine-v1` cache like the ShinyColors files.

## Arknights models

The Live2D tab's **Arknights** source streams from the fan database
[Ark-Models](https://github.com/isHarryh/Ark-Models). One manifest lists all
3,331 models and their exact files:

- **Operators** - 977 building chibis: 441 defaults and 536 skins.
- **Enemies** - 2,254 battle models, tagged normal / elite / boss.
- **Illustrations** - 100 animated E2 illustrations (whole scenes, background
  parts included; 400-540 bones and a ~2400px texture each, so they are the
  heaviest models in the tab).

`models_data.json` (2 MB) maps a folder key to its type, English appellation,
Chinese name, skin group and `assetList` (`.skel`, `.atlas`, `.png`). The files
live in `models/`, `models_enemies/` and `models_illust/` on
`raw.githubusercontent.com` (CORS `*`), so no proxy or deployment change is
needed. jsDelivr mirrors the same paths.

Skeletons are **Spine 3.8 binary** `.skel` files, parsed by the bundled 3.8
runtime. Their header leads with the skeleton hash *string*, then the version
(`3.8.99`), unlike the 4.x files that start with two int32 hashes; the sniffer
accepts both layouts. Skin/illustration folders and page names carry `#`
(`002_amiya_epoque#4`, `dyn_illust_char_003_kalts_boc#6.png`), so every URL
segment - including the atlas page name - is percent-encoded. The page textures
are premultiplied without an atlas `pma:` flag, so they are loaded with
`pma: true` to avoid alpha halos.

Pick a model from the **Arknights** section of the Live2D tab:

1. choose a category: **Operators**, **Enemies** or **Illustrations**;
2. operators split into **Defaults** / **Skins**, enemies into
   **Normal** / **Elite** / **Boss**;
3. search by appellation, (Chinese) name or folder id, then pick a model.

The persona path is `arknights/<folder>` (with `#` written as `~`, because the
MS packet separates its fields with `#`), and the wire payload is
`sc:arknights/<folder>:<body>*<zoom>`. Bodies come from the skeleton:
building chibis offer `Default`, `Interact`, `Move`, `Relax`, `Sit`, `Sleep`
(`Default` is the idle), illustrations offer `Start`/`Idle`/`Interact`/
`Special`, and enemies their battle clips. There are no overlay clips, so the
overlay rows stay hidden. The offset-pad ghost and the Live2D preview work
exactly as they do for the other sources.

Assets belong to HYPERGRYPH; the repository is a community extraction for
study. Only the manifest and the model files are fetched - nothing is vendored
here - and every response goes through the shared `lemmyao-spine-v1` cache.

## Counter:Side models

The Live2D tab's **Counter:Side** source streams from the community
[Asset_spine archive](https://github.com/terabraincs/Asset_spine). Its
`spine/manifest.json` lists every model with its own JSON/atlas URLs:

- **Employees** - combat animations and SD chibis (478 + 498 models).
- **Illustrations** - full standing art and operator variants (636 + 42 + 255).
- **Trophies** - skill/decorative/unit trophies (124 + 154 + 56 + 35).
- **Effects & UI** - battle effects and event scenes (279 + 46).

Skeletons are **Spine 3.7 JSON** (`3.7.93`), parsed by the bundled 3.7
runtime. The archive lives on `raw.githubusercontent.com` (CORS `*`), so no
proxy is needed; the repository is far past jsDelivr's package limit, so raw
GitHub is the only host. Everything is cache-first through
`lemmyao-spine-v1`. Some exports omit the zero-frame `time` on drawOrder/event
frames, which the 3.7 parser turns into a NaN duration and rejects; the loader
defaults that time to 0 and falls back to the sibling 3.x parser for other
export quirks.

Pick a model from the **Counter:Side** section of the Live2D tab:

1. choose a group: **Employees**, **Illustrations**, **Trophies** or
   **Effects & UI**;
2. narrow by the archive's category (counts shown) or leave **All**;
3. search by display name, asset name or bundle, then pick a model.

The persona path is `counter/<bundle>/<variant>` and the wire payload is
`sc:counter/<bundle>/<variant>:<body>*<zoom>`. Bodies come from the skeleton
(`ASTAND` is the idle, plus `RUN`, `ATTACK1`, damage clips, trophy/effect
clips). Model lookup is case-insensitive because AO lowercases the emote
field on the way back. The offset-pad ghost and the preview work as for every
other source. Clients that do not support personas show the missing
sprite (no crash), and a client with Live2D disabled renders the character's
2D emote instead. Assets belong to NEXON/Studiobside; the archive is community
storage for study.

## Trickcal chibis

The Live2D tab's **Trickcal** source uses
[Loot & Waifus](https://lootandwaifus.com/trickcal-chibi-go-characters/) for the
roster and its public
[`/api/trickcal/characters.json`](https://lootandwaifus.com/api/trickcal/characters.json)
endpoint. The API is a static JSON dump with names, roles, elements and guide
metadata; it does not contain skin URLs.

The client builds asset names naively from the API name:

```text
Vivi        -> /l2d/trickcal/Vivi/Vivi.{skel,atlas}.asset
               /l2d/trickcal/Vivi/ViviSkin1.{skel,atlas}.asset
Vivi (Divine) -> /l2d/trickcal/Vivi%20%28Divine%29/ViviDivine.{skel,atlas}.asset
                 /l2d/trickcal/Vivi%20%28Divine%29/ViviDivineSkin1.{skel,atlas}.asset
```

The `.png` URL is never constructed - the atlas page name is authoritative, so
an export may use any page name. Assets are Spine 4.1 binaries with
premultiplied pages and CORS `*`, so no proxy or deployment change is needed.
They are cache-first through `lemmyao-spine-v1`.

Most characters follow the name pattern. A small hand-maintained exception
table covers the known misspellings, alternate romanizations and numbering
gaps (`Annette -> Arnet`, `Caesar -> Scizor`, `Selene -> Selline` with no base,
`Belita -> Skin1, Skin3`, `Swimsuit Kommy -> KommySwim`, and `ED -> folder Ed`).
Skin counts are discovered with `HEAD` requests until the first 404; known
exceptions use their exact list instead. If a character or skin still cannot
be found, the tab shows:

> This character needs to be fixed. Report it to the maintainer.

The persona path is
`trickcal/<percent-encoded folder>/<skeleton stem>`, e.g.
`trickcal/Vivi%20%28Divine%29/ViviDivine`; the wire payload is
`sc:trickcal/<folder>/<stem>:<body>*<zoom>`. The default body is `Idle_1`, and
Trickcal's `Idle_*` clips are recognized as idles. There are no overlay clips;
`Talk_1` is a body clip, not an automatic talking layer. The offset-pad ghost,
position/zoom controls and pairing work as for every other source.

