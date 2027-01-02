// Draws assets/planispan-social.png, the image shown when a link to Planispan is shared and the
// cover of the repository. It uses the sample plan and its real areas.
// Usage: node scripts/social-preview.mjs (needs the Playwright of perf/; PERF_BROWSER_CHANNEL=chrome
// uses the installed Chrome).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { planRooms, planSvg } from "./websitePlan.ts";

const root = `${import.meta.dirname}/..`;
const { chromium } = createRequire(`${root}/perf/package.json`)("playwright");
const labels = Object.fromEntries(planRooms.map(({ name }) => [name, name]));
const css = readFileSync(`${root}/website/site.css`, "utf8").replace(
  "__FONT__",
  `data:font/woff2;base64,${readFileSync(`${root}/src/styles/fonts/ibm-plex-sans-latin-wght-normal.woff2`, "base64")}`,
);

const plan = planSvg({
  title: "",
  labels,
  number: (value) => value.toFixed(2),
  measured: ["Living / Dining", "Kitchen"],
});

const html = `<!doctype html><style>${css}
  html { scrollbar-gutter: auto; }
  body { position: relative; width: 1280px; height: 640px; overflow: hidden; background: var(--shell); }
  .words { position: absolute; top: 72px; left: 72px; width: 400px; }
  .brand { gap: 14px; font-size: 30px; letter-spacing: -0.02em; }
  .brand svg { width: 34px; }
  h1 { margin-top: 148px; font-size: 62px; line-height: 1.04; letter-spacing: -0.035em; }
  p { margin: 24px 0 0; color: var(--muted); font-size: 25px; line-height: 1.4; }
  .plan { --name: 27px; --value: 31px; position: absolute; top: 56px; left: 524px; width: 1010px; max-width: none; box-shadow: 0 2px 10px rgb(0 0 0 / 0.08); }
  .plan .shape { stroke-width: 3px; }
  .plan .window, .plan .thin, .plan .dimension, .plan .furniture > * { stroke-width: 1.5px; }
</style>
<div class="words"><div class="brand"><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="16"/><circle class="hole" cx="16" cy="16" r="8"/></svg>Planispan</div>
<h1>Measure PDF plans</h1><p>Free and open source.<br>Your plans stay with you.</p></div>${plan}`;

const channel = process.env.PERF_BROWSER_CHANNEL;
const browser = await chromium.launch(channel ? { channel } : {});
const page = await browser.newPage({
  viewport: { width: 1280, height: 640 },
  colorScheme: "light",
});
await page.setContent(html);
await page.evaluate("document.fonts.ready");
await page.screenshot({ path: process.argv[2] ?? `${root}/assets/planispan-social.png` });
await browser.close();
