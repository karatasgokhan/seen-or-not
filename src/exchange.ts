import { classifySilence, readingTimeMs, type Outcome, type Reaction } from "./classify";

/**
 * What the user could see at a given moment.
 *  waiting   page visible, no words yet
 *  onscreen  page visible, answer text in view
 *  offscreen page visible, answer scrolled out of view
 *  hidden    page in the background, minimised or closed
 */
export type Phase = "waiting" | "onscreen" | "offscreen" | "hidden";

export interface Span {
  phase: Phase;
  from: number;
  to: number;
}

/** Everything we keep about an exchange. There is no field for text. */
export interface ExchangeRecord {
  id: string;
  delayMs: number;
  firstTextMs: number | null;
  onScreenMs: number;
  neededMs: number;
  outcome: Outcome;
}

/**
 * Follows one question and its answer as a list of time spans.
 * The caller passes the clock in, so tests can run without waiting.
 */
export class Exchange {
  readonly spans: Span[] = [];
  firstTextMs: number | null = null;
  reaction: Reaction | null = null;

  private text = "";
  private done = false;
  private inView = false;
  private finishedOnScreen = false;
  private phaseStart: number;

  constructor(
    readonly id: string,
    readonly delayMs: number,
    private readonly startedAt: number,
    private pageVisible: boolean,
  ) {
    this.phaseStart = startedAt;
  }

  get phase(): Phase {
    if (!this.pageVisible) return "hidden";
    if (this.firstTextMs === null) return "waiting";
    return this.inView ? "onscreen" : "offscreen";
  }

  addText(chunk: string, now: number): void {
    this.change(now, () => {
      this.text += chunk;
      this.firstTextMs ??= now - this.startedAt;
    });
  }

  finish(now: number): void {
    this.change(now, () => (this.done = true));
  }

  setPageVisible(visible: boolean, now: number): void {
    this.change(now, () => (this.pageVisible = visible));
  }

  setInView(inView: boolean, now: number): void {
    this.change(now, () => (this.inView = inView));
  }

  /** All spans so far, including the one still running. */
  timeline(now: number): Span[] {
    const running = { phase: this.phase, from: this.phaseStart, to: now };
    return [...this.spans, running]
      .filter((span) => span.to > span.from)
      .map((span) => ({
        phase: span.phase,
        from: span.from - this.startedAt,
        to: span.to - this.startedAt,
      }));
  }

  /** The result if the conversation ended right now. */
  snapshot(now: number): ExchangeRecord {
    const onScreenMs = this.timeline(now)
      .filter((span) => span.phase === "onscreen")
      .reduce((sum, span) => sum + span.to - span.from, 0);
    const neededMs = readingTimeMs(this.text);
    const { finishedOnScreen } = this;
    return {
      id: this.id,
      delayMs: this.delayMs,
      firstTextMs: this.firstTextMs,
      onScreenMs,
      neededMs,
      outcome: this.reaction ?? classifySilence({ onScreenMs, neededMs, finishedOnScreen }),
    };
  }

  /** While the user is still here and undecided, it is too early to count this one. */
  isSettled(now: number): boolean {
    return (
      this.reaction !== null || !this.pageVisible || this.snapshot(now).outcome === "saw"
    );
  }

  /** Apply a change and, if it moved us to another phase, close the old span. */
  private change(now: number, apply: () => void): void {
    const before = this.phase;
    apply();
    if (this.phase !== before) {
      this.spans.push({ phase: before, from: this.phaseStart, to: now });
      this.phaseStart = now;
    }
    if (this.done && this.phase === "onscreen") this.finishedOnScreen = true;
  }
}
