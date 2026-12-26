import { beforeEach, describe, expect, it } from "vitest";
import { Exchange } from "../src/exchange";

// 50 words, so the answer needs 10 seconds on screen.
const ANSWER = "word ".repeat(50);

describe("Exchange", () => {
  let exchange: Exchange;

  beforeEach(() => {
    exchange = new Exchange("id", 5000, 1000, true); // Asked at 1000 on the clock.
    exchange.setInView(true, 1010);
  });

  it("left before the first words", () => {
    exchange.setPageVisible(false, 4000);
    expect(exchange.snapshot(4000)).toMatchObject({
      outcome: "left_before",
      firstTextMs: null,
      onScreenMs: 0,
    });
    expect(exchange.isSettled(4000)).toBe(true);
  });

  it("an answer that finished in a background tab was not seen", () => {
    exchange.setPageVisible(false, 4000);
    exchange.addText(ANSWER, 6000);
    exchange.finish(7000);
    expect(exchange.snapshot(60_000)).toMatchObject({ outcome: "left_before", onScreenMs: 0 });
  });

  it("left while the answer was streaming", () => {
    exchange.addText("word ".repeat(10), 6000);
    exchange.setPageVisible(false, 8000);
    exchange.addText("word ".repeat(40), 9000);
    exchange.finish(9000);
    expect(exchange.snapshot(60_000)).toMatchObject({
      outcome: "left_midway",
      firstTextMs: 5000,
      onScreenMs: 2000,
    });
  });

  it("stayed long enough to read", () => {
    exchange.addText(ANSWER, 6000);
    exchange.finish(8000);
    expect(exchange.snapshot(15_999).outcome).toBe("left_midway");
    expect(exchange.isSettled(15_999)).toBe(false);
    expect(exchange.snapshot(16_000).outcome).toBe("saw");
    expect(exchange.isSettled(16_000)).toBe(true);
  });

  it("someone who comes back and reads has seen it", () => {
    exchange.setPageVisible(false, 2000);
    exchange.addText(ANSWER, 6000);
    exchange.finish(6000);
    exchange.setPageVisible(true, 30_000);
    expect(exchange.isSettled(31_000)).toBe(false);
    expect(exchange.snapshot(40_000)).toMatchObject({ outcome: "saw", onScreenMs: 10_000 });
  });

  it("does not count time while the answer is scrolled away", () => {
    exchange.addText(ANSWER, 6000);
    exchange.finish(6000);
    exchange.setInView(false, 8000);
    exchange.setInView(true, 50_000);
    expect(exchange.snapshot(51_000).onScreenMs).toBe(3000);
  });

  it("what the user says beats timing", () => {
    exchange.addText("word", 6000);
    exchange.reaction = "handover";
    exchange.setPageVisible(false, 6100);
    expect(exchange.snapshot(6100).outcome).toBe("handover");
  });

  it("reports the timeline from the moment of asking", () => {
    exchange.addText(ANSWER, 6000);
    exchange.setPageVisible(false, 9000);
    expect(exchange.timeline(10_000)).toEqual([
      { phase: "waiting", from: 0, to: 5000 },
      { phase: "onscreen", from: 5000, to: 8000 },
      { phase: "hidden", from: 8000, to: 9000 },
    ]);
  });

  it("keeps no text in the record", () => {
    exchange.addText("secret words", 6000);
    expect(JSON.stringify(exchange.snapshot(7000))).not.toContain("secret");
    expect(Object.keys(exchange.snapshot(7000)).sort()).toEqual([
      "delayMs",
      "firstTextMs",
      "id",
      "neededMs",
      "onScreenMs",
      "outcome",
    ]);
  });
});
