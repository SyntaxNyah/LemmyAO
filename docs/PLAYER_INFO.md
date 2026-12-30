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
- FantaCode mods (desktop AO2, and any non-JSON connection) receive the same
  value as the standard `PU` `ipid` data type (wire value 4); the core PU
  handler stores it, and an empty value never clears a known IPID.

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

- `state.masterAreas` — the full global list, including hidden rooms;
- `state.areaView` — the last collapsed/non-browse FA view;
- `state.learnedHubRooms` — hub rooms from `TP` or a browse response;
- `state.players` — grouped by `player.area` against the global list.

When Nyathena sends the `TP` topology snapshot (see `TOPOLOGY.md`), it is
authoritative: exact hub membership is used, including non-contiguous rooms,
and later `FA` views never overwrite the master/collapsed view.

Without `TP`, a single hub between normal anchors is inferred by walking the
master list in step with the collapsed view. Adjacent unlearned hubs are left
empty rather than guessing their boundary; expanding one sends the server's
browse click, learns `["◀ Back to the area list", ...rooms]`, then immediately
sends the back click and caches the room names in `state.learnedHubRooms`.

Clicking a room sends `MC` with the room name. The server matches area names
globally, so the tree never has to keep the temporary browse FA list open.

## Mobile

- The panel remains the normal scrollable panel; no fixed width or horizontal
  overflow.
- Area/hub rows are at least 48px tall; star buttons and other touch controls
  use 44px targets on narrow or coarse-pointer screens.
- Character names are right-aligned above/next to the ID column; long IPIDs are
  visually shortened (full value in the tooltip) rather than using a smaller
  font.
- The favourite star sits inside the area/room card, keeping hubs and normal
  areas the same outer width so a normal area never looks nested under a hub.
- Pair/Unpair and moderator Kick/Ban actions sit behind a burger menu on the right of each user row.
- The player-count chip inside the area card is the collapse control; hiding
  players removes the rows entirely instead of leaving a button gap below.
- Hub names and player rows wrap (`overflow-wrap: anywhere`); user IDs stack
  their IDs onto a second line on narrow screens.
- Hub expansion is a local button tap, not a hover or double-click-only action.
