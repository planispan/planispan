import { copyFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const PT = 72 / 25.4;
const SHEET = { width: 420, height: 297 };
/** Sheet number, origin and millimetres per metre of the drawings, as in scripts/sample. */
export const GROUND = { sheet: 4, x: 32, y: 44, perMetre: 20 };
export const SITE = { sheet: 2, x: 25, y: 40, perMetre: 5 };

/** Where a point of a drawing, in metres, is on its sheet: from 0 to 1 across the page. */
export const onSheet = (x, y, drawing = GROUND) => [
  (drawing.x + x * drawing.perMetre) / SHEET.width,
  (drawing.y + y * drawing.perMetre) / SHEET.height,
];

/** Writes the sample plan and an earlier revision: with a study, and the kitchen still open. */
export async function createPlans(folder) {
  const source = path.resolve(import.meta.dirname, "../../assets/orchard-house-sample.pdf");
  const current = path.join(folder, "orchard-house.pdf");
  copyFileSync(source, current);

  const revision = await PDFDocument.load(await readFile(source));
  const page = revision.getPage(3);
  const place = (x, y) => {
    const [across, down] = onSheet(x, y);
    return { x: across * SHEET.width * PT, y: (1 - down) * SHEET.height * PT };
  };
  const box = (x1, y1, x2, y2, color) => {
    const from = place(x1, y2);
    const to = place(x2, y1);
    page.drawRectangle({ ...from, width: to.x - from.x, height: to.y - from.y, color });
  };
  const wall = rgb(0.2, 0.22, 0.25);
  box(6.9, 0.3, 7.0, 3.6, rgb(1, 1, 1));
  box(0.3, 3.0, 3.6, 3.1, wall);
  box(3.6, 0.3, 3.7, 1.6, wall);
  box(3.6, 2.4, 3.7, 3.1, wall);
  const font = await revision.embedFont(StandardFonts.Helvetica);
  page.drawText("Study", { ...place(1.6, 1.8), size: 11, font, color: wall });
  const earlier = path.join(folder, "orchard-house-rev-A.pdf");
  writeFileSync(earlier, await revision.save());
  return { current, earlier };
}
