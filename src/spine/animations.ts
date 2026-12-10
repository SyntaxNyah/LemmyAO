/**
 * Pure helpers over a spine skeleton's animation list. Used by the courtroom
 * controller (emote → animation mapping) and the Settings viewer (buttons).
 */

/** One animation from the skeleton, as the viewer lists it. */
export interface SpineAnimation {
  name: string;
  /** Seconds, as spine stores it. */
  duration: number;
}

interface SkeletonDataLike {
  animations?: { name?: unknown; duration?: unknown }[];
}

/** Normalizes a parsed skeleton's animation list (name + duration). */
export function readAnimations(skeletonData: unknown): SpineAnimation[] {
  const list = (skeletonData as SkeletonDataLike | null)?.animations;
  if (!Array.isArray(list)) return [];
  return list.map((animation) => ({
    name: String(animation?.name ?? ""),
    duration: Number(animation?.duration ?? 0) || 0,
  }));
}

/** Animation names that count as speech for characters that ship one. */
export const TALK_ANIMATION_NAMES = ["talk", "talking", "lip_wait", "mouth"];

/**
 * `face_`/`lip_`/`eye_` clips are overlay layers (they merge cleanly with a
 * body animation); everything else poses the body and must play alone.
 */
export function isOverlayAnimation(name: string): boolean {
  return /^(face|lip|eye)_/i.test(String(name ?? ""));
}

interface LoopEventLike {
  time?: unknown;
  name?: unknown;
  data?: { name?: unknown };
}

/** Every event list an animation carries, raw JSON or parsed runtime shape. */
function eventListsOf(animation: unknown): LoopEventLike[][] {
  const lists: LoopEventLike[][] = [];
  const record = animation as { events?: unknown; timelines?: unknown } | null;
  // Raw spine JSON keeps a clip's events straight on the animation object;
  // parsed runtime data keeps them in an EventTimeline inside `timelines`.
  if (Array.isArray(record?.events)) lists.push(record.events as LoopEventLike[]);
  if (Array.isArray(record?.timelines)) {
    for (const timeline of record.timelines) {
      const events = (timeline as { events?: unknown } | null)?.events;
      if (Array.isArray(events)) lists.push(events as LoopEventLike[]);
    }
  }
  return lists;
}

/** The clip's first usable loop_start time, from either shape. */
function firstLoopStart(animation: unknown, duration: number): number | undefined {
  for (const events of eventListsOf(animation)) {
    for (const event of events) {
      const name = String(event?.name ?? event?.data?.name ?? "");
      if (name !== "loop_start") continue;
      const time = Number(event?.time);
      if (!Number.isFinite(time)) continue;
      const start = Math.max(0, time);
      if (duration > 0 && start >= duration) continue;
      return start;
    }
  }
  return undefined;
}

/**
 * The first ShinyColors `loop_start` event time (seconds) per animation, read
 * statically so an unticked Preanim can skip the intro on the very first play.
 * Accepts the raw skeleton JSON (animations keyed by name, events straight on
 * the clip) as well as parsed runtime data (animations list, event timelines)
 * — pixi-spine builds that don't declare event data top-level drop the marker
 * from the parsed timelines, but the JSON still has it.
 */
export function readLoopStarts(skeletonData: unknown): Map<string, number> {
  const starts = new Map<string, number>();
  const animations = (skeletonData as { animations?: unknown } | null)?.animations;
  if (!animations) return starts;
  const entries = Array.isArray(animations)
    ? animations.map((animation) => ({
      name: String((animation as { name?: unknown } | null)?.name ?? ""),
      duration: Number((animation as { duration?: unknown } | null)?.duration ?? 0) || 0,
      source: animation,
    }))
    : Object.entries(animations as Record<string, unknown>).map(([name, source]) => ({
      name,
      duration: 0,
      source,
    }));
  for (const entry of entries) {
    if (!entry.name) continue;
    const start = firstLoopStart(entry.source, entry.duration);
    if (start !== undefined) starts.set(entry.name, start);
  }
  return starts;
}

/**
 * The first state track, as pixi-spine exposes it. `trackTime` counts up
 * without wrapping; looping playback wraps it inside `getAnimationTime()`.
 */
export interface SpineTrackLike {
  trackTime?: number;
  timeScale?: number;
  loop?: boolean;
  animation?: { name?: string; duration?: number } | null;
}

/**
 * Whether a state track is still playing. A looping track never ends (its
 * `trackTime` grows past the clip and playback wraps), so it must count as
 * live no matter how long it has run — otherwise the liveness safety net
 * re-issues an idle loop over and over.
 */
export function isLiveTrack(track: SpineTrackLike | null | undefined): boolean {
  if (!track || track.timeScale === 0) return false;
  if (track.loop) return true;
  const duration = track.animation?.duration ?? 0;
  return !(duration > 0) || (track.trackTime ?? 0) < duration - 1e-3;
}

/**
 * A loop point that can safely be seeked to: non-negative and before the clip
 * ends. Anything else (missing, or a value past the duration — which makes a
 * track complete instantly and read as a freeze) is unusable.
 */
export function validLoopStart(start: number | undefined, duration: number): number | undefined {
  if (start === undefined || !Number.isFinite(start) || start < 0) return undefined;
  if (duration > 0 && start >= duration) return undefined;
  return start;
}

/**
 * A char.ini anim stem ("normal", or a legacy "normal.png") as the matching
 * animation name, without fallbacks: null when the skeleton has no such
 * animation. Comparison is case-insensitive because AO lowercases its tags.
 */
export function findAnimation(
  animations: readonly SpineAnimation[],
  wanted: string | null | undefined,
): string | null {
  const target = String(wanted ?? "").trim().toLowerCase();
  if (!target) return null;
  const stem = target.replace(/\.[a-z0-9]+$/, "");
  const match =
    animations.find((a) => a.name.toLowerCase() === target) ??
    animations.find((a) => a.name.toLowerCase() === stem);
  return match ? match.name : null;
}

/**
 * The animation to loop for an emote: its own animation when the skeleton has
 * one, else `wait`, else the first animation. Null for an empty skeleton.
 */
export function resolveAnimation(
  animations: readonly SpineAnimation[],
  wanted: string | null | undefined,
): string | null {
  const match = findAnimation(animations, wanted);
  if (match) return match;
  const wait = animations.find((a) => a.name.toLowerCase() === "wait");
  return wait?.name ?? animations[0]?.name ?? null;
}

/**
 * The idle clip to fall back on when nothing specific is chosen: ShinyColors
 * ships `wait`, Nikke ships `idle`, and otherwise the first animation.
 */
export function resolveIdle(animations: readonly SpineAnimation[]): string | null {
  for (const wanted of ["wait", "idle", "idle_1", "default", "astand", "stand"]) {
    const match = animations.find((animation) => animation.name.toLowerCase() === wanted);
    if (match) return match.name;
  }
  // Trickcal names its idle variants Idle_1 / Idle_2 rather than a single
  // `idle`; accept any such prefix before falling back to an attack pose.
  const idle = animations.find((animation) => /^idle(?:[_.\s-]|$)/i.test(animation.name));
  return idle?.name ?? animations[0]?.name ?? null;
}

/** The talking-loop animation, when the skeleton has one. */
export function resolveTalkAnimation(animations: readonly SpineAnimation[]): string | null {
  for (const name of TALK_ANIMATION_NAMES) {
    const match = animations.find((a) => a.name.toLowerCase() === name);
    if (match) return match.name;
  }
  return null;
}

/** An animation's length in ms (0 when missing). */
export function animationDurationMs(
  animations: readonly SpineAnimation[],
  name: string | null | undefined,
): number {
  const match = animations.find((a) => a.name === name);
  return match ? Math.max(0, Math.round(match.duration * 1000)) : 0;
}

/** The settings viewer's initial buttons: `wait`, else the first animation. */
export function defaultCheckedAnimations(animations: readonly SpineAnimation[]): string[] {
  const wait = animations.find((a) => a.name.toLowerCase() === "wait");
  if (wait) return [wait.name];
  return animations.length > 0 ? [animations[0].name] : [];
}

