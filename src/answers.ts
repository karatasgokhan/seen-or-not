import data from "../answers.json";

export const questions = data.answers.map((entry) => entry.question);

/** Set by `npm run dev:server`. The public build never calls a server. */
export const usesServer = import.meta.env.VITE_USE_SERVER === "true";

type StreamAnswer = (
  question: string,
  delayMs: number,
  onText: (chunk: string) => void,
  signal: AbortSignal,
) => Promise<void>;

const WORDS_PER_SECOND = 7;

/** Streams a prepared answer inside the browser. */
export const streamPrepared: StreamAnswer = (question, delayMs, onText, signal) => {
  const match = data.answers.find((entry) => entry.question === question);
  const words = (match?.answer ?? data.fallback).split(" ");
  const start = performance.now();
  let sent = 0;

  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      // Browsers slow timers down in background tabs. Working from elapsed time
      // instead of counting ticks keeps the answer on schedule there too.
      const elapsed = performance.now() - start - delayMs;
      if (elapsed < 0) return;
      const due = Math.min(words.length, 1 + Math.floor((elapsed / 1000) * WORDS_PER_SECOND));
      if (due > sent) {
        onText(words.slice(sent, due).join(" ") + (due < words.length ? " " : ""));
        sent = due;
      }
      if (sent === words.length) {
        clearInterval(timer);
        resolve();
      }
    }, 50);
    signal.addEventListener("abort", () => {
      clearInterval(timer);
      reject(signal.reason);
    });
  });
};

/** Streams plain text from the Python server. */
export const streamFromServer: StreamAnswer = async (question, delayMs, onText, signal) => {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, delay_ms: delayMs }),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(`chat answered ${response.status}`);

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    if (value) onText(value);
  }
};

export const streamAnswer = usesServer ? streamFromServer : streamPrepared;
