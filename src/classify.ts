/**
 * The rule this demo is about: which conversations count as resolved?
 * Pure functions with no browser APIs, so every case can be unit tested.
 */

/** What we can say about a user who gave no feedback and asked for nobody. */
export type Silence = "saw" | "left_before" | "left_midway";

/** Something the user told us directly. It always wins over timing. */
export type Reaction = "confirmed" | "not_helpful" | "handover";

export type Outcome = Reaction | Silence;

export interface Timing {
  /** How long answer text was on screen while the page was visible. */
  onScreenMs: number;
  /** How long this answer needs to stay on screen to count as readable. */
  neededMs: number;
  /** Was the complete answer on screen at some point? */
  finishedOnScreen: boolean;
}

/**
 * Brysbaert's review of 190 studies puts most adults between 175 and 300 words
 * per minute for silent reading of English non-fiction. We use the fast end on
 * purpose: someone who left sooner than this very likely did not read it all.
 */
export const FAST_READER_WPM = 300;

export function readingTimeMs(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return (words / FAST_READER_WPM) * 60_000;
}

export function classifySilence(timing: Timing): Silence {
  if (timing.onScreenMs === 0) return "left_before";
  if (timing.finishedOnScreen && timing.onScreenMs >= timing.neededMs) return "saw";
  return "left_midway";
}

export type Counts = Record<Outcome, number>;

export interface Rates {
  total: number;
  counts: Counts;
  /** Confirmed plus everyone who stayed silent, whatever the reason. */
  usual: number;
  /** Confirmed plus only the silent users who had the answer in front of them. */
  seenOnly: number;
}

export function computeRates(outcomes: Outcome[]): Rates {
  const counts: Counts = {
    confirmed: 0,
    saw: 0,
    left_midway: 0,
    left_before: 0,
    not_helpful: 0,
    handover: 0,
  };
  for (const outcome of outcomes) counts[outcome] += 1;

  const total = outcomes.length;
  const seen = counts.confirmed + counts.saw;
  const silentButUnseen = counts.left_before + counts.left_midway;
  return {
    total,
    counts,
    usual: total === 0 ? 0 : (seen + silentButUnseen) / total,
    seenOnly: total === 0 ? 0 : seen / total,
  };
}
