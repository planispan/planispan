import { SAMPLE_GEOMETRY, area, perimeter, type Pair } from "./sample/geometry.mjs";

const { ground } = SAMPLE_GEOMETRY;
const [WIDTH, HEIGHT] = ground.size;
const WALL = 0.3;
/** Drawing units per metre: whole numbers keep the markup short. */
const UNIT = 100;
const u = (value: number) => Math.round(value * UNIT);

export interface PlanRoom {
  name: string;
  poly: Pair[];
  area: number;
  perimeter: number;
}

export const planRooms: PlanRoom[] = ground.rooms.map(({ name, poly }) => ({
  name,
  poly,
  area: area(poly),
  perimeter: perimeter(poly),
}));

/** Where each room's name and its value sit, clear of doors and furniture at every size. */
const LABELS: Record<string, { name: Pair; value: Pair }> = {
  "Living / Dining": { name: [3.4, 1.9], value: [3.4, 2.36] },
  Kitchen: { name: [8.1, 1.9], value: [8.1, 2.36] },
  Corridor: { name: [7.4, 4.39], value: [9.25, 4.3] },
  "Bedroom 1": { name: [5.45, 6.4], value: [5.45, 6.86] },
  Bath: { name: [8.55, 6.3], value: [8.55, 6.76] },
  "Bedroom 2": { name: [11.2, 6.4], value: [11.2, 6.86] },
};

/** A value over the plan. Its size lives in the style sheet, so it never depends on the text. */
const tag = ([x, y]: Pair, text: string) =>
  `<g class="tag" transform="translate(${u(x)} ${u(y)})"><rect/><text>${text}</text></g>`;

const rect = (name: string, [x1, y1, x2, y2]: readonly number[]) =>
  `<rect class="${name}" x="${u(x1!)}" y="${u(y1!)}" width="${u(x2! - x1!)}" height="${u(y2! - y1!)}"/>`;
const polygon = (name: string, poly: Pair[]) =>
  `<polygon class="${name}" points="${poly.map(([x, y]) => `${u(x)},${u(y)}`).join(" ")}"/>`;
const line = (name: string, path: string) => `<path class="${name}" d="${path}"/>`;

export interface PlanText {
  /** Accessible description of the drawing. */
  title: string;
  /** Names to print, by the name in the sample. */
  labels: Record<string, string>;
  number: (value: number) => string;
  /** Rooms shown as measured. */
  measured: readonly string[];
}

/** Ground floor of the Orchard House sample, drawn from the same geometry as the sample PDF. */
export function planSvg({ title, labels, number, measured }: PlanText): string {
  const windows = ground.windows.map(({ side, a, b }) => {
    const box = {
      N: [a, 0, b, WALL],
      S: [a, HEIGHT - WALL, b, HEIGHT],
      O: [0, a, WALL, b],
      E: [WIDTH - WALL, a, WIDTH, b],
    }[side]!;
    const [x1, y1, x2, y2] = box as [number, number, number, number];
    const glass =
      side === "N" || side === "S"
        ? `M${u(x1)} ${u((y1 + y2) / 2)}H${u(x2)}`
        : `M${u((x1 + x2) / 2)} ${u(y1)}V${u(y2)}`;
    return rect("window", box) + line("thin", glass);
  });
  const doors = ground.doors.map(({ hole, hinge, open, closed, w }) => {
    // The gap reaches a little into both rooms, so no hairline is left where it meets them.
    const [x1, y1, x2, y2] = hole;
    const outside = x2 === WIDTH ? 0 : 0.02;
    const gap =
      x2 - x1 < y2 - y1 ? [x1 - 0.02, y1, x2 + outside, y2] : [x1, y1 - 0.02, x2, y2 + 0.02];
    const tip = [hinge[0] + open[0] * w, hinge[1] + open[1] * w] as const;
    const end = [hinge[0] + closed[0] * w, hinge[1] + closed[1] * w] as const;
    const sweep = open[0] * closed[1] - open[1] * closed[0] > 0 ? 1 : 0;
    return (
      rect("paper", gap) +
      line(
        "thin",
        `M${u(hinge[0])} ${u(hinge[1])}L${u(tip[0])} ${u(tip[1])}A${u(w)} ${u(w)} 0 0 ${sweep} ${u(end[0])} ${u(end[1])}`,
      )
    );
  });
  const { c, d, chairs, chair, chairR } = ground.table;
  const furniture = [
    `<circle cx="${u(c[0])}" cy="${u(c[1])}" r="${u(d / 2)}"/>`,
    ...Array.from({ length: chairs }, (_, index) => {
      const turn = (index * 360) / chairs + 30;
      return `<rect x="${u(-chair / 2)}" y="${u(-chairR - chair / 2)}" width="${u(chair)}" height="${u(chair)}" transform="translate(${u(c[0])} ${u(c[1])}) rotate(${turn})"/>`;
    }),
    rect("island", ground.island),
    rect("bath", [7.7, 7.3, 9.4, 8.05]),
    rect("bed", [4.45, 7.25, 6.45, 8.15]),
    rect("bed", [10.2, 7.25, 12.2, 8.15]),
  ];
  const tick = (x: number, y: number) => `M${u(x) - 11} ${u(y) + 11}l22 -22`;
  const rooms = planRooms.map(({ name, poly, area: size }, index) => {
    const on = measured.includes(name) ? " on" : "";
    return `<g class="measure${on}" data-plan-room="${index}">${polygon("shape", poly)}${tag(LABELS[name]!.value, `${number(size)} m²`)}</g>`;
  });
  return `<svg class="plan" viewBox="-90 -80 1420 960" role="img" aria-label="${title}">
<rect class="paper" x="-90" y="-80" width="1420" height="960"/>
${rect("wall", [0, 0, WIDTH, HEIGHT])}${planRooms.map(({ poly }) => polygon("paper", poly)).join("")}
${windows.join("")}${doors.join("")}
<g class="furniture">${furniture.join("")}</g>
${line("dimension", `M0 -40H${u(WIDTH)}${tick(0, -0.4)}${tick(WIDTH, -0.4)}M-40 0V${u(HEIGHT)}${tick(-0.4, 0)}${tick(-0.4, HEIGHT)}`)}
<text class="dimension-text" x="${u(WIDTH / 2)}" y="-50">${number(WIDTH)}</text>
<text class="dimension-text" transform="translate(-50 ${u(HEIGHT / 2)}) rotate(-90)">${number(HEIGHT)}</text>
${rooms.join("")}
${planRooms.map(({ name }) => `<text class="room-name" x="${u(LABELS[name]!.name[0])}" y="${u(LABELS[name]!.name[1])}">${labels[name]}</text>`).join("")}
<g class="measure" data-plan-rectangle>${rect("shape", [0, 0, 0, 0])}${tag([0, 0], "")}</g>
</svg>`;
}
