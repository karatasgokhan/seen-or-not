import { describe, expect, it } from "vitest";
import { classifySilence, computeRates, readingTimeMs } from "../src/classify";

describe("readingTimeMs", () => {
  it("uses 300 words per minute", () => {
    expect(readingTimeMs("word ".repeat(50))).toBe(10_000);
    expect(readingTimeMs("")).toBe(0);
  });
});

describe("classifySilence", () => {
  const neededMs = 8000;

  it.each([
    ["nothing was ever on screen", 0, false, "left_before"],
    ["the answer was cut short", 3000, false, "left_midway"],
    ["it finished but the user left too soon to read it", 7999, true, "left_midway"],
    ["a slow stream was watched for long, but not to the end", 20_000, false, "left_midway"],
    ["it finished and stayed long enough", 8000, true, "saw"],
  ])("%s", (_name, onScreenMs, finishedOnScreen, expected) => {
    expect(classifySilence({ onScreenMs, neededMs, finishedOnScreen })).toBe(expected);
  });
});

describe("computeRates", () => {
  it("counts all silence in the usual rate, and only seen answers in the other", () => {
    const rates = computeRates([
      "confirmed",
      "saw",
      "saw",
      "left_midway",
      "left_before",
      "left_before",
      "not_helpful",
      "handover",
    ]);
    expect(rates.usual).toBe(6 / 8);
    expect(rates.seenOnly).toBe(3 / 8);
    expect(rates.counts.left_before).toBe(2);
  });

  it("does not divide by zero", () => {
    expect(computeRates([])).toMatchObject({ total: 0, usual: 0, seenOnly: 0 });
  });
});
