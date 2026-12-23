// Records the clips of Help & getting started from the production build, in both themes.
// Usage: npm run build, npm --prefix perf ci, then node scripts/guide/record.mjs [topic…]
// Needs ffmpeg. It prints the start of each step: they must match src/app/HelpGuideDialog.tsx.
// GUIDE_OUT changes the output folder and GUIDE_THEMES keeps some themes, such as `light`.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { startPreview } from "../../perf/preview.mjs";
import { Director, HEIGHT, WIDTH } from "./director.mjs";
import { scenes } from "./scenes.mjs";
import { createPlans } from "./plans.mjs";

const root = path.resolve(import.meta.dirname, "../..");
// The performance tooling owns the browser; the app itself does not depend on it.
const { chromium } = createRequire(path.join(root, "perf/package.json"))("playwright");

const output = path.resolve(process.env.GUIDE_OUT || path.join(root, "assets/guide"));
const themes = (process.env.GUIDE_THEMES || "light,dark").split(",");
const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !(name in scenes));
if (unknown.length) throw new Error(`Unknown topics: ${unknown.join(", ")}`);
const names = wanted.length ? wanted : Object.keys(scenes);

mkdirSync(output, { recursive: true });
const temporary = mkdtempSync(path.join(tmpdir(), "planispan-guide-"));
const server = await startPreview(Number(process.env.GUIDE_PORT || 4193));
const browser = await chromium.launch();
try {
  const plans = await createPlans(temporary);
  for (const name of names) {
    for (const theme of themes) {
      const context = await browser.newContext({
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 2,
        colorScheme: theme,
        locale: "en-US",
        reducedMotion: "reduce",
      });
      const compositor = await browser.newPage();
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        await page.goto(server.url);
        const director = new Director(page, theme);
        await scenes[name]({ director, page, plans });
        const file = path.join(output, `${name}-${theme}`);
        const { duration, steps } = await director.render(compositor, file);
        console.log(`${name}-${theme}: ${duration} s, steps at ${steps.join(", ")}`);
      } catch (error) {
        const page = context.pages()[0];
        await page?.screenshot({ path: path.join(output, `${name}-${theme}-failed.png`) });
        throw new Error(`${name}-${theme} failed`, { cause: error });
      } finally {
        await context.close();
        await compositor.close();
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(temporary, { recursive: true, force: true });
}
