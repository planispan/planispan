// What happens in each clip. The setup before `begin` is not recorded.
import { GROUND, SITE, onSheet } from "./plans.mjs";

const FILES = [
  ["orchard-house-rev-A.pdf", "12 Mar 2026", "212 KB"],
  ["orchard-house.pdf", "2 Jun 2026", "208 KB"],
  ["roof-details.pdf", "28 May 2026", "1.4 MB"],
  ["site-survey.pdf", "9 Feb 2026", "3.1 MB"],
];

const button = (page, name) => page.getByRole("button", { name }).first();
const canvas = (page) => page.locator('canvas[aria-label^="PDF page"]');

async function planReady(page) {
  await canvas(page).waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(900);
}

/** Opens the plan on one of its drawings, with a scale if asked. */
async function openPlan(page, path, { drawing = GROUND, scale } = {}) {
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Open PDF").click();
  await (await chooser).setFiles(path);
  await planReady(page);
  for (let sheet = 1; sheet < drawing.sheet; sheet += 1) {
    await button(page, "Next page").click();
    await page.waitForTimeout(300);
  }
  await planReady(page);
  if (scale) {
    await button(page, "Add scale").click();
    await page.getByRole("menuitem", { name: scale, exact: true }).click();
    await page.waitForTimeout(500);
  }
}

/** Opens the sample project, in one of the workspace modules if asked. */
async function openSample(page, module) {
  await button(page, "Try a sample").click();
  await planReady(page);
  if (module) {
    await button(page, /^Workspace module/).click();
    await page.getByRole("menuitemradio", { name: module }).click();
    await page.waitForTimeout(400);
  }
}

/** A point of a drawing on screen, from its metres. */
async function onPlan(page, x, y, drawing = GROUND) {
  const box = await canvas(page).boundingBox();
  const [across, down] = onSheet(x, y, drawing);
  return { x: box.x + box.width * across, y: box.y + box.height * down };
}

async function begin(director, pointer) {
  if (pointer) director.pointer = pointer;
  await director.page.mouse.move(director.pointer.x, director.pointer.y);
  await director.shoot({ fade: 0, settle: 500 });
  director.step();
  director.hold(0.6);
}

/** Draws a shape from corner to corner with two clicks, or by dragging. */
async function drawBox(director, from, to, { drag = false } = {}) {
  await director.move(from);
  if (!drag) await director.press({ settle: 80 });
  await director.follow(to, { drag });
  if (!drag) await director.press();
}

const tool = (page, name) => button(page, new RegExp(`^${name}, `));

export const scenes = {
  async open({ director: d, page, plans }) {
    await begin(d);
    const open = button(page, "Open PDF");
    await d.camera(open, { zoom: 1.7 });
    d.hold(0.3);
    await d.chooseFile(
      async () => {
        await d.move(open);
        d.hold(0.12);
        d.clicks.push(d.time);
        await page.mouse.click(d.pointer.x, d.pointer.y);
        d.hold(0.35);
        await d.camera(null, { seconds: 0.6 });
        d.hold(0.3);
        d.step();
      },
      { files: FILES, pick: "orchard-house.pdf", path: plans.current },
    );
    await planReady(page);
    d.hold(0.4);
    await d.shoot({ fade: 0.3 });
    d.hold(1);
    d.step();
    const next = button(page, "Next page");
    await d.camera(next, { zoom: 1.35 });
    for (let sheet = 1; sheet < 4; sheet += 1) {
      await d.click(next, { settle: 900 });
      d.hold(0.5);
    }
    await d.camera(null);
    d.hold(2);
  },
  async scale({ director: d, page, plans }) {
    await openPlan(page, plans.current);
    await begin(d);
    const title = await onPlan(page, 1.2, -1.1);
    await d.camera(title, { zoom: 2 });
    d.hold(0.4);
    await d.move(await onPlan(page, 2.8, -0.75));
    const [from, to] = [await onPlan(page, 0, -1.2), await onPlan(page, 2.45, -0.9)];
    await d.mark({ ...from, width: to.x - from.x, height: to.y - from.y }, 1.8);
    d.hold(1.7);
    d.step();
    const add = button(page, "Add scale");
    await d.camera(add, { zoom: 1.8 });
    await d.click(add);
    d.hold(0.7);
    await d.click(page.getByRole("menuitem", { name: "1:50", exact: true }), { settle: 500 });
    d.hold(1.2);
    d.step();
    await d.mark(page.getByText("Active", { exact: true }).first(), 1.8);
    d.hold(2);
    const check = button(page, /^Check scale/);
    await d.move(check);
    d.hold(1.4);
    await d.camera(null);
    d.hold(1.6);
  },

  async measure({ director: d, page, plans }) {
    await openPlan(page, plans.current, { scale: "1:50" });
    await begin(d);
    await d.camera(tool(page, "Rectangle"), { zoom: 1.7 });
    await d.click(tool(page, "Rectangle"));
    d.hold(1);
    d.step();
    await d.camera(await onPlan(page, 9.85, 2.6), { zoom: 1.9 });
    await drawBox(d, await onPlan(page, 7, 0.3), await onPlan(page, 12.7, 3.6));
    d.hold(1.2);
    d.step();
    await d.move(await onPlan(page, 10.9, 3));
    d.hold(2);
    await d.camera(null);
    d.hold(1.6);
  },

  async subtract({ director: d, page, plans }) {
    await openPlan(page, plans.current, { scale: "1:50" });
    await tool(page, "Rectangle").click();
    for (const corner of [
      [7, 0.3],
      [12.7, 3.6],
    ]) {
      const { x, y } = await onPlan(page, ...corner);
      await page.mouse.move(x, y);
      await page.mouse.click(x, y);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("v");
    await page.waitForTimeout(400);
    await begin(d);
    await d.camera(await onPlan(page, 9.4, 2.6), { zoom: 1.6 });
    await d.click(await onPlan(page, 8.2, 2.9));
    d.hold(0.8);
    d.step();
    await d.camera(null, { seconds: 0.7 });
    await d.click(button(page, "Subtract area"));
    await d.camera(button(page, "Subtract area"), { zoom: 1.6, seconds: 0.7 });
    await d.click(button(page, "Cutout shape"));
    d.hold(0.3);
    await d.click(page.getByRole("menuitemradio", { name: "Rectangle" }));
    d.hold(0.6);
    d.step();
    await d.camera(await onPlan(page, 9.85, 2.2), { zoom: 1.9 });
    await drawBox(d, await onPlan(page, 11.3, -0.1), await onPlan(page, 13.3, 1.4));
    d.hold(1.8);
    await d.camera(null);
    d.hold(1.6);
  },

  async count({ director: d, page, plans }) {
    await openPlan(page, plans.current, { drawing: SITE });
    await begin(d);
    await d.camera(tool(page, "Count"), { zoom: 1.6 });
    await d.click(tool(page, "Count"));
    d.hold(0.6);
    await d.click(button(page, "Find similar"));
    d.hold(0.7);
    d.step();
    await d.camera(await onPlan(page, 14, 27, SITE), { zoom: 1.7 });
    await drawBox(d, await onPlan(page, 7.6, 25.6, SITE), await onPlan(page, 12.4, 30.4, SITE), {
      drag: true,
    });
    await page.getByRole("button", { name: /^Add \d+ items/ }).waitFor();
    await d.shoot();
    d.hold(1);
    await d.camera(null);
    d.hold(1);
    d.step();
    await d.click(button(page, /^Add \d+ items/));
    d.hold(0.8);
    // The section line crosses this tree, so the search leaves it out.
    const missed = await onPlan(page, 4, 25, SITE);
    await d.camera(missed, { zoom: 1.7 });
    await d.click(missed);
    d.hold(1);
    await d.camera(null);
    d.hold(1.6);
  },

  async markups({ director: d, page, plans }) {
    await openPlan(page, plans.current);
    await begin(d);
    await d.camera(tool(page, "Markup"), { zoom: 1.6 });
    await d.click(tool(page, "Markup"), { settle: 600 });
    d.hold(0.7);
    await d.click(button(page, "Callout"));
    d.hold(0.6);
    d.step();
    await d.camera(await onPlan(page, 10.6, 2.4), { zoom: 1.8 });
    await drawBox(d, await onPlan(page, 11.2, 2.2), await onPlan(page, 13.6, 4.2));
    await d.type("Check sink position");
    d.hold(0.4);
    await d.click(await onPlan(page, 9.4, 4.3));
    d.hold(1);
    d.step();
    await d.camera(tool(page, "Markup"), { zoom: 1.6 });
    await d.click(tool(page, "Markup"), { settle: 600 });
    await d.click(button(page, "Stamp"));
    await d.camera(null);
    d.hold(0.4);
    await d.click(await onPlan(page, 14.4, 7.2));
    d.hold(2.2);
  },

  async takeoff({ director: d, page }) {
    await openSample(page);
    await begin(d);
    const module = button(page, /^Workspace module/);
    await d.camera(module, { zoom: 1.6 });
    await d.click(module);
    d.hold(0.5);
    await d.click(page.getByRole("menuitemradio", { name: "Takeoff" }), { settle: 500 });
    d.hold(1);
    d.step();
    await d.move(button(page, /^Living: /));
    d.hold(1.2);
    await d.camera(null, { seconds: 0.7 });
    await d.click(button(page, "Open full workspace"), { settle: 600 });
    d.hold(1.4);
    d.step();
    const dialog = page.getByRole("dialog");
    const living = dialog.getByRole("button", { name: "Living", exact: true });
    await d.camera(living, { zoom: 1.35, at: [2, 0.5] });
    await d.click(living, { settle: 500 });
    d.hold(3);
  },

  async rates({ director: d, page }) {
    await openSample(page, "Takeoff");
    await begin(d);
    await d.camera(button(page, "Manage classifications"), { zoom: 1.7 });
    await d.click(button(page, "Manage classifications"), { settle: 600 });
    await d.camera(null, { seconds: 0.6 });
    d.hold(1);
    await d.click(button(page, "Set rates"), { settle: 500 });
    d.hold(0.6);
    d.step();
    const price = page.getByLabel("Unit price");
    await d.camera(price, { zoom: 1.6 });
    await d.click(price);
    await page.keyboard.press("ControlOrMeta+a");
    await d.type("25", { every: 0.18 });
    d.hold(0.5);
    await d.click(page.getByText("Choose a currency"));
    await d.type("euro", { every: 0.12 });
    d.hold(0.3);
    await d.click(page.getByRole("option", { name: /EUR/ }).first());
    d.hold(0.8);
    d.step();
    await d.camera(null);
    await d.click(button(page, /^Save$/), { settle: 500 });
    d.hold(0.4);
    await d.camera(
      page
        .getByRole("dialog")
        .getByText(/25\.00 EUR/)
        .first(),
      { zoom: 1.4, at: [-2, 0.5] },
    );
    d.hold(2.6);
  },

  async compare({ director: d, page, plans }) {
    await openPlan(page, plans.current);
    await begin(d);
    const view = button(page, "View options");
    await d.camera(view, { zoom: 1.4 });
    await d.click(view);
    d.hold(1);
    d.step();
    await d.camera(null, { seconds: 0.7 });
    const compare = button(page, /^Compare with another PDF/);
    await d.chooseFile(
      async () => {
        await d.move(compare);
        d.hold(0.12);
        d.clicks.push(d.time);
        await page.mouse.click(d.pointer.x, d.pointer.y);
        d.hold(0.3);
      },
      { files: FILES, pick: "orchard-house-rev-A.pdf", path: plans.earlier },
    );
    await page
      .getByText(/^Comparing with/)
      .first()
      .waitFor();
    await page.waitForTimeout(1500);
    await d.shoot({ fade: 0.3 });
    d.hold(0.8);
    d.step();
    await d.camera(await onPlan(page, 3.4, 3), { zoom: 1.7 });
    await d.move(await onPlan(page, 2.4, 2.4));
    d.hold(2.4);
    await d.camera(null);
    d.hold(1.6);
  },

  async export({ director: d, page }) {
    await openSample(page);
    await begin(d);
    const open = button(page, /^Export$/);
    await d.camera(open, { zoom: 1.6 });
    await d.click(open, { settle: 600 });
    await d.camera(null, { seconds: 0.7 });
    d.hold(1.8);
    d.step();
    const totals = page.getByText("Project totals", { exact: true });
    await d.camera(totals, { zoom: 1.5 });
    await d.click(totals);
    d.hold(1.4);
    d.step();
    await d.camera(null, { seconds: 0.7 });
    await d.click(button(page, /^Export (ZIP|CSV)/), { settle: 700 });
    d.hold(2.4);
  },
};
