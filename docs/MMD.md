# MMD (3D) characters

LemmyAO can render MikuMikuDance characters in the courtroom with Babylon.js
and [babylon-mmd](https://github.com/noname0310/babylon-mmd). One render
canvas is reparented into whichever `.client_char` slot is speaking, so
flipping, offsets and panning keep working.

Babylon is **only downloaded the first time a 3D character speaks** — 2D
sessions never load it. Spine characters (`.json`) use a separate pipeline;
see [SPINE.md](SPINE.md).

## Making a character

A 3D character is a normal AO character folder plus a PMX model and VMD
motions:

```
characters/apollo/
  char.ini
  Apollo.pmx
  normal.vmd
  objection.vmd
  (a)normal.png …   ← sprites still needed for icons, pair partners and
                      other players who don't run 3D
```

Declare the model in `char.ini`:

```ini
[Options]
name = Apollo
showname = Apollo Justice
side = def
blips = male
model = Apollo.pmx
```

### How motions map

| What | Where it comes from |
| --- | --- |
| Emote loop | The emote's `anim` name + `.vmd` in the character folder, e.g. `anim = normal` → `normal.vmd`; `(a)normal.vmd` is tried as a fallback (some packs prefix files that way). A block-format name that already carries an extension is used as-is. |
| Preanim | The emote's `preanim` name `.vmd`, played once. Its length drives the delay before talking starts. |
| Postanim | When switching from one emote to another on the same character, the leaving emote's `postanim` `.vmd` plays before the next intro, so the body passes through its base pose instead of snapping. |
| Camera | The emote's `camera` `.vmd` (one carrying a camera track) drives the view while that emote plays; without one the default skeleton-framed camera is used. |
| Talking | Mouth vowel morphs (`あいうえお`, `TalkA_A_L`-style exports) are layered over the single mouth-free base motion while the text types. |

The legacy `[Emotions]` line format works for the loop:

```ini
[Emotions]
number = 2
1 = Normal#-#normal#0#1
2 = Objection#objection#pointing#1#1
```

The block format is needed for `postanim`/`camera` (and gives every emote its
own file names):

```ini
[emote normal]
anim = normal.vmd
[emote pointing]
anim = pointing.vmd
preanim = objection.vmd
postanim = normal.vmd
camera = zoom-camera.vmd
```

Motions are optional: a missing `.vmd` is skipped, letting the model sit in
its base pose rather than failing the whole character.

### Textures

PMX texture references are read before the model loads, so packs whose PNGs
were re-encoded to `.webp` on the host still work: when a referenced texture
404s, its `.webp` sibling is used instead.

### Assets and CORS

PMX and VMD files are read with `fetch`, so the asset host must allow
cross-origin reads for the client's origin. Sprites are loaded as images and
are more forgiving.

## Trying it locally

1. Put the character in `dev-assets/characters/<name>/` (a gitignored local
   mirror served by the dev server and the demo server).
2. `bun run server`, open the printed URL, and pick the character from the
   roster (add its name to `ROSTER` in `server.ts`).
