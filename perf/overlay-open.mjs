/* global document, window, performance, requestAnimationFrame, PerformanceObserver, MouseEvent -- used in browser callbacks. */
// Times how long each dialog and menu takes to appear, the first time and again, in the production
// build with a slowed CPU. Run `npm run build` first. By default the idle preloads have finished.
// OVERLAY_COLD=1 stops them and slows the network, as when a surface is opened before they get to
// it. OVERLAY_CPU and OVERLAY_SAMPLES change the slowdown and the samples; OVERLAY_ONLY keeps the
// surfaces whose name contains the text. Warm openings must stay inside BUDGET_MS and free of long
// tasks; cold ones are only reported.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startPreview } from "./preview.mjs";

const cpu = Number(process.env.OVERLAY_CPU || 4);
const samples = Number(process.env.OVERLAY_SAMPLES || 3);
const cold = process.env.OVERLAY_COLD === "1";
const only = (process.env.OVERLAY_ONLY || "").toLowerCase();
const port = Number(process.env.OVERLAY_PORT || 4188);

const OVERLAY = 'dialog[open], [role="dialog"], [role="menu"], [popover]:popover-open';
const BUDGET_MS = 100;
const button = (name) => (page) => page.getByRole("button", { name }).first();

// Every surface of a sample opens in the same page, in this order, so a later one can reuse code
// that an earlier one loaded. `prepare` runs outside the timer and leaves the trigger on screen.
const surfaces = [
  { name: "Workspace menu", trigger: button(/^Workspace module/) },
  { name: "Scale menu", trigger: button(/^Active scale/) },
  { name: "Save status", trigger: button(/^Saved on this device/) },
  {
    name: "View options",

    trigger: button("View options"),
  },
  {
    name: "Plan context menu",

    event: "contextmenu",
    trigger: (page) => page.locator("canvas").last(),
  },
  { name: "Search", trigger: button(/^Search/) },
  { name: "Help", trigger: button("Help & getting started") },
  { name: "Settings", trigger: button("Settings") },
  { name: "Projects", trigger: button(/^Projects/) },
  { name: "Export", trigger: button("Export") },
  {
    name: "Takeoff workspace",

    trigger: button("Open full workspace"),
    prepare: async (page) => {
      await button(/^Workspace module/)(page).click();
      await page.getByRole("menuitemradio", { name: "Takeoff" }).click();
    },
  },
];

/** Resolves with the delay to the first frame showing the surface and the frames that follow. */
function observeOpening({ overlay, type }) {
  window.__opening = new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error(`Nothing opened after ${type}`)), 5000);
    let start = 0;
    let longTask = 0;
    const tasks = new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (entry.startTime + entry.duration > start) longTask = Math.max(longTask, entry.duration);
    });
    tasks.observe({ entryTypes: ["longtask"] });
    const finish = (visible) => {
      const frames = [];
      let previous = visible;
      const frame = (now) => {
        frames.push(now - previous);
        previous = now;
        if (now - visible < 300) return requestAnimationFrame(frame);
        tasks.disconnect();
        resolve({ open: visible - start, worstFrame: Math.max(...frames), longTask });
      };
      requestAnimationFrame(frame);
    };
    const shown = () =>
      [...document.querySelectorAll(overlay)].some((element) => element.checkVisibility());
    document.addEventListener(
      type,
      (event) => {
        start = event.timeStamp;
        const poll = () =>
          shown()
            ? requestAnimationFrame(() => finish(performance.now()))
            : requestAnimationFrame(poll);
        poll();
      },
      { capture: true, once: true },
    );
  });
}

async function measure(page, surface) {
  const { event = "click" } = surface;
  const trigger = surface.trigger(page);
  await trigger.waitFor();
  await page.evaluate(observeOpening, { overlay: OVERLAY, type: event });
  // A synthetic event has no hover before it, like a keyboard or a touch press: the worst case.
  await trigger.evaluate((element, type) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    element.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: type === "contextmenu" ? 2 : 0,
        clientX: x + width / 2,
        clientY: y + height / 2,
      }),
    );
  }, event);
  const result = await page.evaluate(() => window.__opening);
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    (selector) =>
      ![...document.querySelectorAll(selector)].some((element) => element.checkVisibility()),
    OVERLAY,
  );
  await page.waitForTimeout(100);
  return result;
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const chosen = surfaces.filter(({ name }) => name.toLowerCase().includes(only));
const runs = Object.fromEntries(chosen.map(({ name }) => [name, { first: [], again: [] }]));
const { url, close } = await startPreview(port);
const browser = await chromium.launch();
try {
  for (let sample = 0; sample < samples; sample += 1) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
    });
    context.setDefaultTimeout(10_000);
    const page = await context.newPage();
    if (cold) await page.addInitScript(() => (window.requestIdleCallback = () => 0));
    await page.goto(url);
    await page.getByRole("button", { name: "Try a sample" }).click();
    await button(/^Workspace module/)(page).waitFor();
    await page.waitForTimeout(cold ? 1000 : 3000);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
    if (cold) {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 40,
        downloadThroughput: 1_250_000,
        uploadThroughput: 1_250_000,
      });
    }
    for (const surface of chosen) {
      try {
        await surface.prepare?.(page);
        runs[surface.name].first.push(await measure(page, surface));
        runs[surface.name].again.push(await measure(page, surface));
      } catch (error) {
        throw new Error(`Could not measure ${surface.name}`, { cause: error });
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
  await close();
}

const summary = (results) =>
  Object.fromEntries(
    ["open", "worstFrame", "longTask"].map((key) => [
      key,
      Math.round(median(results.map((result) => result[key]))),
    ]),
  );
const results = Object.fromEntries(
  Object.entries(runs).map(([name, { first, again }]) => [
    name,
    { first: summary(first), again: summary(again) },
  ]),
);
console.table(
  Object.fromEntries(
    Object.entries(results).map(([name, { first, again }]) => [
      name,
      { first: first.open, again: again.open, frame: first.worstFrame, task: first.longTask },
    ]),
  ),
);
const output = path.join(import.meta.dirname, `results/overlay-open${cold ? "-cold" : ""}.json`);
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify({ cpu, samples, cold, results }, null, 2)}\n`);

const slow = Object.entries(results).filter(
  ([, { first, again }]) => Math.max(first.open, again.open) > BUDGET_MS || first.longTask > 0,
);
if (!cold && slow.length > 0) {
  console.error(`Slow to open: ${slow.map(([name]) => name).join(", ")}`);
  process.exitCode = 1;
}
