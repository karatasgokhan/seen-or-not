import { usesServer } from "./answers";
import type { ExchangeRecord } from "./exchange";

const KEY = "seen-or-not/records";

/**
 * Records live in this browser's localStorage, so a visitor who closes the tab
 * finds that exchange in the panel on the next visit.
 */
export function loadRecords(): Map<string, ExchangeRecord> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as ExchangeRecord[];
    return new Map(saved.map((record) => [record.id, record]));
  } catch {
    return new Map(); // Storage is blocked or damaged: start empty.
  }
}

export function saveRecords(records: Map<string, ExchangeRecord>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...records.values()]));
  } catch {
    // Storage is blocked: the panel still works until the page is closed.
  }
}

/**
 * sendBeacon hands the request to the browser, which can deliver it after the
 * page is gone. A normal fetch may be cancelled at that moment.
 */
export function sendRecord(record: ExchangeRecord): void {
  if (!usesServer) return;
  const body = new Blob([JSON.stringify(record)], { type: "application/json" });
  navigator.sendBeacon("/api/metrics", body);
}

/**
 * Takes back a record that was sent earlier. A user can leave first and the
 * model can fail afterwards. By then the server already has "left before".
 */
export function withdrawRecord(id: string): void {
  if (!usesServer) return;
  fetch(`/api/metrics/${id}`, { method: "DELETE", keepalive: true }).catch(() => {
    // The server is gone, and its records with it.
  });
}
