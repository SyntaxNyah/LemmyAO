import { state, type Player } from "../../core/state";

/** The name a player is listed under: their last showname, else the character, else the OOC name. */
export const displayName = (p: Player) => {
  const custom = state.spokenShownames[p.charId] ?? p.showName;
  return custom || p.charName || p.name || `Player ${p.id}`;
};

/**
 * The IPID shown to moderators. The full value goes in the tooltip; the visible
 * form is cut to a short prefix so a long fingerprint can never wrap a player
 * row into a tall column on a narrow panel.
 */
export const displayIpid = (ipid: string) => {
  if (!ipid) return "—";
  return ipid.length > 12 ? `${ipid.slice(0, 10)}…` : ipid;
};
