import { questions, streamAnswer } from "./answers";
import { delayAt, drawChart } from "./chart";
import { computeRates, type Outcome, type Reaction } from "./classify";
import { Exchange, type ExchangeRecord } from "./exchange";
import { loadRecords, saveRecords, sendRecord, withdrawRecord } from "./records";
import { ASSUMPTIONS, simulate } from "./simulate";

const byId = <T extends Element = HTMLElement>(id: string) =>
  document.getElementById(id) as unknown as T;

const LABELS: Record<Outcome, string> = {
  confirmed: "Confirmed",
  saw: "Saw it and went quiet",
  left_midway: "Left midway",
  left_before: "Left before seeing it",
  not_helpful: "Said it did not help",
  handover: "Asked for a person",
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const isVisible = () => document.visibilityState === "visible";

const log = byId("log");
const delayInput = byId<HTMLInputElement>("delay");
const questionInput = byId<HTMLInputElement>("question");

let records = loadRecords();
let current: Exchange | null = null;
let abort = new AbortController();

// ---- Asking ---------------------------------------------------------------

async function ask(question: string): Promise<void> {
  endCurrent();
  byId("hint").hidden = true;

  const delayMs = Number(delayInput.value) * 1000;
  const exchange = new Exchange(crypto.randomUUID(), delayMs, performance.now(), isVisible());
  current = exchange;
  abort = new AbortController();

  addMessage("user", question);
  const answer = addMessage("assistant", "");
  const row = addReactions(exchange);
  const stopWatching = watchInView(answer, exchange);
  scrollToEnd();

  try {
    await streamAnswer(
      question,
      delayMs,
      (chunk) => {
        const follow = isNearEnd();
        answer.textContent += chunk;
        for (const button of row.querySelectorAll("button")) button.disabled = false;
        exchange.addText(chunk, performance.now());
        if (follow) scrollToEnd();
      },
      abort.signal,
    );
    exchange.finish(performance.now());
  } catch {
    stopWatching();
    row.remove();
    if (current !== exchange) {
      answer.textContent ||= "You moved on before the first words arrived.";
      return;
    }
    // A technical failure says nothing about the user, so it is not counted.
    // If the user left before it happened, a record exists and has to go.
    current = null;
    if (records.delete(exchange.id)) {
      saveRecords(records);
      withdrawRecord(exchange.id);
    }
    answer.textContent = "The answer could not be loaded. This exchange is not counted.";
    showNoExchange("The answer could not be loaded, so nothing was counted.");
    render();
  }
}

/** A new question closes the previous exchange with whatever happened so far. */
function endCurrent(): void {
  if (!current) return;
  keep(current);
  current = null;
  abort.abort();
}

function keep(exchange: Exchange): void {
  const record = exchange.snapshot(performance.now());
  records.set(record.id, record);
  saveRecords(records);
  sendRecord(record);
}

// ---- Watching -------------------------------------------------------------

// Hidden is the last state a page can reliably observe: closing the tab, going
// to another page and switching tabs all pass through it. We cannot tell which
// one it was, so we save now and overwrite the record if the user comes back.
document.addEventListener("visibilitychange", () => {
  if (!current) return;
  current.setPageVisible(isVisible(), performance.now());
  if (!isVisible()) keep(current);
  render();
});

/** The answer counts as on screen while at least half of it is in view. */
function watchInView(answer: HTMLElement, exchange: Exchange): () => void {
  const observer = new IntersectionObserver(
    (entries) => {
      const latest = entries[entries.length - 1];
      exchange.setInView(latest.intersectionRatio >= 0.5, performance.now());
    },
    { threshold: [0, 0.5] },
  );
  observer.observe(answer);
  return () => observer.disconnect();
}

// ---- Chat elements --------------------------------------------------------

function addMessage(author: "user" | "assistant", text: string): HTMLElement {
  const message = document.createElement("p");
  message.className = `message ${author}`;
  message.textContent = text; // textContent, so nothing typed can become markup.
  log.append(message);
  return message;
}

function addReactions(exchange: Exchange): HTMLElement {
  const row = document.createElement("div");
  row.className = "reactions";
  const choices: [Reaction, string][] = [
    ["confirmed", "This helped"],
    ["not_helpful", "Did not help"],
    ["handover", "Talk to a person"],
  ];
  for (const [reaction, label] of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = reaction !== "handover"; // Nothing to judge until words arrive.
    button.addEventListener("click", () => {
      exchange.reaction = reaction;
      for (const other of row.children) other.setAttribute("aria-pressed", String(other === button));
      if (exchange === current) keep(exchange);
      else updateReaction(exchange.id, reaction);
      render();
    });
    row.append(button);
  }
  log.append(row);
  return row;
}

/** Feedback on an older answer: its timing is closed, only the outcome changes. */
function updateReaction(id: string, reaction: Reaction): void {
  const record = records.get(id);
  if (!record) return;
  record.outcome = reaction;
  saveRecords(records);
  sendRecord(record);
}

const isNearEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
const scrollToEnd = () => (log.scrollTop = log.scrollHeight);

// ---- Panel ----------------------------------------------------------------

function render(): void {
  const now = performance.now();
  if (current) renderExchange(current, now);

  // The open exchange joins the totals only once there is something to say.
  const shown = new Map<string, ExchangeRecord>(records);
  if (current) {
    if (current.isSettled(now)) shown.set(current.id, current.snapshot(now));
    else shown.delete(current.id);
  }
  const { total, counts, usual, seenOnly } = computeRates(
    [...shown.values()].map((record) => record.outcome),
  );
  byId("usual").textContent = total ? percent(usual) : "–";
  byId("seen").textContent = total ? percent(seenOnly) : "–";
  byId("counts").replaceChildren(
    ...(Object.keys(LABELS) as Outcome[]).map((outcome) => {
      const row = document.createElement("div");
      const name = document.createElement("dt");
      const count = document.createElement("dd");
      name.textContent = LABELS[outcome];
      count.textContent = String(counts[outcome]);
      row.append(name, count);
      return row;
    }),
  );
}

/** Empties "This exchange" when there is no longer one to follow. */
function showNoExchange(message: string): void {
  byId("timeline").replaceChildren();
  byId("now").textContent = message;
}

function renderExchange(exchange: Exchange, now: number): void {
  const spans = exchange.timeline(now);
  const total = spans.at(-1)?.to ?? 1;
  byId("timeline").replaceChildren(
    ...spans.map((span) => {
      const bar = document.createElement("i");
      bar.className = span.phase;
      bar.style.flexGrow = String((span.to - span.from) / total);
      return bar;
    }),
  );

  const { firstTextMs, onScreenMs, neededMs, outcome } = exchange.snapshot(now);
  const label = exchange.isSettled(now) ? "Counted as" : "If you left now";
  const detail =
    firstTextMs === null
      ? `No words yet after ${seconds(total)}.`
      : `First words after ${seconds(firstTextMs)}. On screen for ${seconds(onScreenMs)}, ` +
        `and it needs ${seconds(neededMs)} to be read.`;
  const result = document.createElement("strong");
  result.textContent = `${label}: ${LABELS[outcome]}`;
  byId("now").replaceChildren(result, detail);
}

// ---- Simulation -----------------------------------------------------------

const points = Array.from({ length: 21 }, (_, delay) => ({ delay, rates: simulate(delay) }));
const chart = byId<SVGSVGElement>("chart");

function renderSimulation(delay: number): void {
  drawChart(chart, points, delay);
  const { usual, seenOnly } = points[delay].rates;
  const key = (className: string) => {
    const dot = document.createElement("span");
    dot.className = `dot ${className}`;
    return dot;
  };
  byId("readout").replaceChildren(
    `At ${delay} s:`,
    key("usual"),
    `usual rate ${percent(usual)}`,
    key("seen"),
    `seen only ${percent(seenOnly)}`,
  );
}

const showSetDelay = () => renderSimulation(Number(delayInput.value));
chart.addEventListener("pointermove", (event) =>
  renderSimulation(delayAt(chart, event.clientX, points.length - 1)),
);
chart.addEventListener("pointerleave", showSetDelay);
new ResizeObserver(showSetDelay).observe(chart);

byId("table").replaceChildren(
  ...points
    .filter((point) => point.delay % 5 === 0)
    .map(({ delay, rates }) => {
      const row = document.createElement("tr");
      for (const text of [`${delay} s`, percent(rates.usual), percent(rates.seenOnly)]) {
        row.insertCell().textContent = text;
      }
      return row;
    }),
);

byId("assumptions").replaceChildren(
  ...[
    `${ASSUMPTIONS.visitors.toLocaleString("en")} visitors, with ${ASSUMPTIONS.averagePatienceSeconds} seconds of patience on average`,
    `${percent(ASSUMPTIONS.leaveMidway)} of those who see the first words leave midway`,
    `${percent(ASSUMPTIONS.confirm)} of the rest say it helped, ${percent(ASSUMPTIONS.sayNotHelpful)} say it did not, ${percent(ASSUMPTIONS.askForPerson)} ask for a person`,
  ].map((text) => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }),
);

// ---- Controls -------------------------------------------------------------

byId("suggestions").replaceChildren(
  ...questions.map((question) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = question;
    button.addEventListener("click", () => void ask(question));
    return button;
  }),
);

byId("form").addEventListener("submit", (event) => {
  event.preventDefault();
  const question = questionInput.value.trim();
  if (!question) return;
  questionInput.value = "";
  void ask(question);
});

delayInput.addEventListener("input", () => {
  byId("delay-value").textContent = `${delayInput.value} s`;
  showSetDelay();
});

byId("clear").addEventListener("click", () => {
  current = null;
  abort.abort();
  records = new Map();
  saveRecords(records);
  showNoExchange("Nothing asked yet.");
  render();
});

render();
setInterval(render, 200);
