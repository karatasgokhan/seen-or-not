import { classifySilence, computeRates, type Outcome, type Rates, type Reaction } from "./classify";

/**
 * Invented visitors, used to show what a longer wait does to both rates.
 * None of these numbers were measured. Change them and the gap changes too.
 */
export const ASSUMPTIONS = {
  visitors: 2000,
  averagePatienceSeconds: 60,
  leaveMidway: 0.1,
  confirm: 0.15,
  sayNotHelpful: 0.1,
  askForPerson: 0.15,
};

interface Visitor {
  patienceMs: number;
  leavesMidway: boolean;
  reaction: Reaction | null;
}

/** Small seeded generator (mulberry32), so everyone sees the same visitors. */
function randomFrom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createVisitors(): Visitor[] {
  const random = randomFrom(1);
  const { confirm, sayNotHelpful, askForPerson } = ASSUMPTIONS;
  return Array.from({ length: ASSUMPTIONS.visitors }, () => {
    const roll = random();
    let reaction: Reaction | null = null;
    if (roll < confirm) reaction = "confirmed";
    else if (roll < confirm + sayNotHelpful) reaction = "not_helpful";
    else if (roll < confirm + sayNotHelpful + askForPerson) reaction = "handover";
    return {
      // Exponential: many leave early, a few wait very long.
      patienceMs: -Math.log(1 - random()) * ASSUMPTIONS.averagePatienceSeconds * 1000,
      leavesMidway: random() < ASSUMPTIONS.leaveMidway,
      reaction,
    };
  });
}

function outcomeFor(visitor: Visitor, delayMs: number): Outcome {
  const neededMs = 8000;
  if (visitor.patienceMs < delayMs) {
    return classifySilence({ onScreenMs: 0, neededMs, finishedOnScreen: false });
  }
  if (visitor.leavesMidway) {
    return classifySilence({ onScreenMs: neededMs / 4, neededMs, finishedOnScreen: false });
  }
  return (
    visitor.reaction ??
    classifySilence({ onScreenMs: neededMs, neededMs, finishedOnScreen: true })
  );
}

const visitors = createVisitors();

/** The same visitors every time. Only the delay is different. */
export function simulate(delaySeconds: number): Rates {
  return computeRates(visitors.map((visitor) => outcomeFor(visitor, delaySeconds * 1000)));
}
