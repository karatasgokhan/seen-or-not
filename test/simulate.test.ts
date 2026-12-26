import { expect, it } from "vitest";
import { simulate } from "../src/simulate";

it("gives the same result every time", () => {
  expect(simulate(10)).toEqual(simulate(10));
});

it("nobody leaves before the first words when there is no wait", () => {
  expect(simulate(0).counts.left_before).toBe(0);
});

it("a longer wait raises the usual rate and lowers the seen only rate", () => {
  for (let delay = 1; delay <= 20; delay += 1) {
    expect(simulate(delay).usual).toBeGreaterThanOrEqual(simulate(delay - 1).usual);
    expect(simulate(delay).seenOnly).toBeLessThanOrEqual(simulate(delay - 1).seenOnly);
  }
  expect(simulate(20).usual).toBeGreaterThan(simulate(0).usual);
  expect(simulate(20).seenOnly).toBeLessThan(simulate(0).seenOnly);
});
