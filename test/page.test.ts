// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import html from "../index.html?raw";

/** Runs the real page against a pretend server, to test what happens when it fails. */

const fetchMock = vi.fn();
const beacon = vi.fn((_url: string, _body: Blob) => true);
const text = (id: string) => document.getElementById(id)!.textContent;

let visibility: DocumentVisibilityState;
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(async () => {
  // jsdom has no layout, so these browser features need a stand-in.
  const observer = class {
    observe() {}
    disconnect() {}
  };
  vi.stubGlobal("IntersectionObserver", observer);
  vi.stubGlobal("ResizeObserver", observer);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  Object.defineProperty(document, "visibilityState", {
    get: () => visibility,
    configurable: true,
  });
  beacon.mockClear();
  localStorage.clear();
  visibility = "visible";

  document.body.innerHTML = html.slice(html.indexOf("<header>"), html.indexOf("<script"));
  vi.stubEnv("VITE_USE_SERVER", "true");
  vi.resetModules();
  await import("../src/main");
});

it("takes back an exchange that was reported before the model failed", async () => {
  let fail = (_response: Response) => {};
  fetchMock
    .mockReturnValueOnce(new Promise<Response>((resolve) => (fail = resolve)))
    .mockResolvedValue(new Response(null, { status: 204 }));

  document.querySelector<HTMLButtonElement>("#suggestions button")!.click();
  setVisibility("hidden");
  expect(beacon).toHaveBeenCalledOnce();
  expect(text("now")).toContain("Counted as: Left before seeing it");
  const [{ id }] = JSON.parse(localStorage.getItem("seen-or-not/records")!);

  fail(new Response(null, { status: 502 }));
  await vi.waitFor(() => expect(text("log")).toContain("This exchange is not counted."));

  // Gone from the server, from this browser and from the panel.
  expect(fetchMock).toHaveBeenLastCalledWith(`/api/metrics/${id}`, {
    method: "DELETE",
    keepalive: true,
  });
  expect(localStorage.getItem("seen-or-not/records")).toBe("[]");
  expect(text("now")).toBe("The answer could not be loaded, so nothing was counted.");
  expect(document.getElementById("timeline")!.childElementCount).toBe(0);
  expect(text("usual")).toBe("–");

  // Coming back must not bring the exchange back.
  setVisibility("visible");
  setVisibility("hidden");
  expect(beacon).toHaveBeenCalledOnce();
});

it("has nothing to take back when the user never left", async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 502 }));
  document.querySelector<HTMLButtonElement>("#suggestions button")!.click();
  await vi.waitFor(() => expect(text("now")).toContain("nothing was counted"));
  expect(fetchMock).toHaveBeenCalledOnce(); // Only the chat request.
});
