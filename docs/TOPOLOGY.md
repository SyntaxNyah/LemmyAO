# Area topology (`TP`) and the Areas tree

## `TP` — authoritative topology extension

LemmyAO registers Nyathena's `TP` custom packet at startup
(`src/topology.ts`). It is JSON-only and **not** part of the AO spec:

```json
{
  "$header": "TP",
  "areas": ["Lobby", "Hub Root", "Extra Room", "RP Room", "Court"],
  "view": ["Lobby", "🌍[H3] Corner ▸ double-click to see its rooms", "Extra Room", "Court"],
  "hubs": [
    { "id": 3, "name": "Corner", "entry": "🌍[H3] Corner ▸ double-click to see its rooms", "rooms": ["Hub Root", "RP Room"] }
  ]
}
```

`TP` replaces the older SM/FA inference while it is present:

- `areas` → `state.masterAreas`; player `area` IDs index this list.
- `view` → `state.areaView`; the collapsed root view used to render hubs.
- `hubs[].rooms` → `state.learnedHubRooms`; exact membership, so adjacent hubs
  and non-contiguous hub rooms need no guessing.
- `state.topologyReady` becomes true. Subsequent `FA` packets only update the
  live per-client view (`state.areas`) and no longer overwrite the master or
  collapsed view.

`SM`, `EM` batch zero, or a reconnect clears `topologyReady`; a fresh `TP`
follows. If no `TP` arrives, the existing SM/FA inference and hub-browse
fallback still work.

## Tree behavior

- Hub rows expand locally; clicking a room sends `MC` by name directly.
- Exact `TP` membership locates each room by name anywhere in the global list,
  so a non-hub area between a hub's root and another room is not swallowed.
- Users are grouped by their global `player.area` index and shown under their
  area/room with name, OOC name and UID; IPID is moderator-only.
- Player counts come from the live roster because hubs disable ARUP.

## User rows

- Character names are right-aligned in their column; UID/IPID sit at the far
  right.
- UID/IPID keep the normal row text size. Long IPIDs are shortened with an
  ellipsis (the full value stays in the tooltip) instead of shrinking the font.
- The favourite star lives inside each area/room card, so hub entries and normal
  areas share the same outer width and a normal area cannot look like it is
  nested under a hub.
- Pair/Unpair and moderator Kick/Ban actions sit on the right of each user row.
- The player-count chip inside each area/room card is the collapse control: tap
  it to hide/show that area's user rows without leaving an empty button under
  the card.
- User lists default open and are separate from hub expansion.
- On touch/coarse-pointer screens, controls keep 44px targets and rows wrap
  without horizontal scrolling.
