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

