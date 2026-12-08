# Areas tree, player identity and mobile layout

## `PI` — player identity extension

LemmyAO registers the Nyathena `PI` custom packet at startup
(`src/playerInfo.ts`). It is JSON-only and **not** part of the AO spec:

```json
{ "$header": "PI", "uid": 100, "ipid": "a1b2c3d4" }
```

- Only moderators with `BAN_INFO` receive it; the server never sends IPIDs to
  ordinary players.
- `uid` is the same value as `Player.id` (the `PR`/`PU` player id).
- The handler writes `ipid` onto an existing roster entry and ignores unknown
  or malformed ids.
- Desktop AO2 mods still receive the legacy `PU` type-4 IPID slot; LemmyAO
  never parses that slot.

UID and OOC names are shown to everyone. `IPID` is rendered only when
`state.self.moderator` is true and the server has delivered one.

## Hub tree

Nyathena presents a multi-room hub as one collapsed entry:

```text
🌍[H3] Corner Hub ▸ double-click to see its rooms
```

The initial `SM` carries the full global area list, including hub rooms, while
each `FA` may collapse hubs into that single entry. Player `area` IDs are
indexes into the **global** list, not the per-client view.

`src/core/areaTree.ts` rebuilds the tree from:

- `state.masterAreas` — the full SM/EM list, including hidden rooms;
- `state.areaView` — the last collapsed/non-browse FA view;
- `state.players` — grouped by `player.area` against the global list.

A single hub between normal anchors is inferred by walking the master list in
step with the collapsed view. Adjacent unlearned hubs are left empty rather
than guessing their boundary; expanding one sends the server's browse click,
learns `["◀ Back to the area list", ...rooms]`, then immediately sends the back
click and caches the room names in `state.learnedHubRooms`.

Clicking a room sends `MC` with the room name. The server matches area names
globally, so the tree never has to keep the temporary browse FA list open.

## Mobile

- The panel remains the normal scrollable panel; no fixed width or horizontal
  overflow.
- Area/hub rows are at least 48px tall; star buttons are 44px wide on screens
  up to 700px.
- Hub names and player rows wrap (`overflow-wrap: anywhere`), and IPIDs are
  selectable so moderators can copy them from a phone.
- User rows stack their IDs onto a second line on narrow screens.
- Hub expansion is a local button tap, not a hover or double-click-only action.
