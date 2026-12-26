import type { Rates } from "./classify";

const HEIGHT = 220;
const MARGIN = { top: 12, right: 20, bottom: 28, left: 40 };

export interface Point {
  delay: number;
  rates: Rates;
}

/** Draws both simulated rates over the delay, with a guide at `selected` seconds. */
export function drawChart(svg: SVGSVGElement, points: Point[], selected: number): void {
  const width = svg.clientWidth;
  const maxDelay = points[points.length - 1].delay;
  const x = (delay: number) =>
    MARGIN.left + (delay / maxDelay) * (width - MARGIN.left - MARGIN.right);
  const y = (rate: number) => MARGIN.top + (1 - rate) * (HEIGHT - MARGIN.top - MARGIN.bottom);
  const path = (rate: (rates: Rates) => number) =>
    points.map((p, i) => `${i ? "L" : "M"}${x(p.delay)},${y(rate(p.rates))}`).join("");
  const here = points[selected].rates;

  // Only numbers computed above go into this markup, never user input.
  svg.setAttribute("viewBox", `0 0 ${width} ${HEIGHT}`);
  svg.innerHTML = `
    ${[0, 0.25, 0.5, 0.75, 1]
      .map(
        (rate) => `
          <line class="grid" x1="${MARGIN.left}" x2="${width - MARGIN.right}" y1="${y(rate)}" y2="${y(rate)}"/>
          <text x="${MARGIN.left - 8}" y="${y(rate) + 4}" text-anchor="end">${rate * 100}%</text>`,
      )
      .join("")}
    ${[0, 5, 10, 15, 20]
      .map(
        (delay) =>
          `<text x="${x(delay)}" y="${HEIGHT - 8}" text-anchor="middle">${delay} s</text>`,
      )
      .join("")}
    <line class="guide" x1="${x(selected)}" x2="${x(selected)}" y1="${y(1)}" y2="${y(0)}"/>
    <path class="usual" d="${path((rates) => rates.usual)}"/>
    <path class="seen" d="${path((rates) => rates.seenOnly)}"/>
    <circle class="usual" cx="${x(selected)}" cy="${y(here.usual)}" r="5"/>
    <circle class="seen" cx="${x(selected)}" cy="${y(here.seenOnly)}" r="5"/>`;
}

/** Which whole second of delay is under the pointer? */
export function delayAt(svg: SVGSVGElement, clientX: number, maxDelay: number): number {
  const box = svg.getBoundingClientRect();
  const share =
    (clientX - box.left - MARGIN.left) / (box.width - MARGIN.left - MARGIN.right);
  return Math.round(Math.min(1, Math.max(0, share)) * maxDelay);
}
