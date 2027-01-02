// Behavior of the static pages in guide/: clips, the plan on the front page and the scale
// calculator. Every page reads and links correctly without it.
const FOOT = 0.3048;
const locale = document.documentElement.lang;

const format = (value, digits = 2) =>
  value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

// The stills follow the system. When the theme was chosen in the app, they follow that instead.
const { theme } = document.documentElement.dataset;
const isDark = () =>
  theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
if (theme)
  for (const source of document.querySelectorAll("picture source"))
    source.media = theme === "dark" ? "all" : "not all";

for (const link of document.querySelectorAll(".frame a")) {
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const frame = link.parentElement;
    const video = document.createElement("video");
    Object.assign(video, {
      src: isDark() ? link.dataset.dark : link.href,
      controls: true,
      autoplay: true,
      muted: true,
      playsInline: true,
    });
    video.setAttribute("aria-label", link.querySelector("img").alt);
    // The still waits on top until the video has a frame to show, and then fades into it.
    const start = () => {
      frame.classList.add("playing");
      setTimeout(() => link.remove(), 500);
    };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(start);
    else video.addEventListener("playing", start, { once: true });
    video.addEventListener("error", () => {
      video.remove();
      link.inert = false;
    });
    frame.prepend(video);
    link.inert = true;
    video.focus({ preventScroll: true });
  });
}

const demo = document.querySelector(".demo");
if (demo) startDemo(demo);

/**
 * A tiny version of the app: click a room to measure it, or drag to measure any rectangle. Every
 * row and label is already in the page; this only switches them on and writes their values.
 */
function startDemo(root) {
  const rooms = JSON.parse(root.dataset.demo);
  const svg = root.querySelector(".plan");
  const buttons = [...root.querySelectorAll("[data-room]")];
  const shapes = [...svg.querySelectorAll("[data-plan-room]")];
  const rectangleRow = root.querySelector(".drawn");
  const rectangleShape = svg.querySelector("[data-plan-rectangle]");
  const units = [...root.querySelectorAll("[data-unit]")];
  const total = root.querySelector("output");
  const corners = rooms.flatMap(({ poly }) => poly);
  const selected = new Set(
    buttons.flatMap((button, index) =>
      button.getAttribute("aria-pressed") === "true" ? index : [],
    ),
  );
  const SNAP = 0.45;
  let unit = "m";
  let rectangle = null;
  let drag = null;

  const size = ([x1, y1, x2, y2]) => Math.abs((x2 - x1) * (y2 - y1));
  const text = (value) =>
    unit === "m" ? `${format(value)} m²` : `${format(value / FOOT ** 2, 1)} ft²`;

  function render() {
    const row = (element, shape, on, value) => {
      element.querySelector(".quantity").textContent = text(value);
      shape.classList.toggle("on", on);
      shape.querySelector("text").textContent = text(value);
    };
    rooms.forEach(({ area }, index) => {
      buttons[index].setAttribute("aria-pressed", String(selected.has(index)));
      row(buttons[index], shapes[index], selected.has(index), area);
    });
    const box = rectangle ?? [0, 0, 0, 0];
    const [x1, y1, x2, y2] = box.map((value) => value * 100);
    const shape = rectangleShape.querySelector(".shape");
    shape.setAttribute("x", Math.min(x1, x2));
    shape.setAttribute("y", Math.min(y1, y2));
    shape.setAttribute("width", Math.abs(x2 - x1));
    shape.setAttribute("height", Math.abs(y2 - y1));
    rectangleShape
      .querySelector(".tag")
      .setAttribute("transform", `translate(${(x1 + x2) / 2} ${(y1 + y2) / 2})`);
    rectangleRow.classList.toggle("on", Boolean(rectangle));
    row(rectangleRow, rectangleShape, Boolean(rectangle), size(box));
    total.textContent = text(
      [...selected].reduce((sum, index) => sum + rooms[index].area, size(box)),
    );
  }

  const toggle = (index) => {
    if (!selected.delete(index)) selected.add(index);
    render();
  };

  function position(event) {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    );
    return [Math.min(13, Math.max(0, point.x / 100)), Math.min(8.5, Math.max(0, point.y / 100))];
  }

  function snapped(at) {
    const distance = ([x, y]) => Math.hypot(x - at[0], y - at[1]);
    const nearest = corners.reduce((best, corner) =>
      distance(corner) < distance(best) ? corner : best,
    );
    return distance(nearest) < SNAP ? nearest : at;
  }

  const inside = ([x, y], poly) =>
    poly.reduce((within, [x1, y1], index) => {
      const [x2, y2] = poly[(index + 1) % poly.length];
      return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !within : within;
    }, false);

  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    svg.setPointerCapture(event.pointerId);
    drag = { at: position(event), x: event.clientX, y: event.clientY, previous: rectangle };
  });
  svg.addEventListener("pointermove", (event) => {
    if (!drag) return;
    drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 8;
    if (!drag.moved) return;
    rectangle = [...snapped(drag.at), ...snapped(position(event))];
    render();
  });
  const stop = (keep) => {
    if (!drag) return;
    const { at, moved, previous } = drag;
    drag = null;
    if (!keep) rectangle = previous;
    else if (!moved) {
      const room = rooms.findIndex(({ poly }) => inside(at, poly));
      if (room >= 0) toggle(room);
      return;
    } else if (size(rectangle) < 0.05) rectangle = previous;
    else {
      // Dragging from corner to corner of a room measures that room.
      const [x1, y1, x2, y2] = rectangle;
      const match = rooms.findIndex(
        ({ poly }) =>
          poly.length === 4 &&
          poly.every(([x, y]) => (x === x1 || x === x2) && (y === y1 || y === y2)),
      );
      if (match >= 0) {
        selected.add(match);
        rectangle = previous;
      }
    }
    render();
  };
  svg.addEventListener("pointerup", () => stop(true));
  svg.addEventListener("pointercancel", () => stop(false));
  const remove = () => {
    rectangle = null;
    render();
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") stop(false);
    if ((event.key === "Delete" || event.key === "Backspace") && rectangle && !drag) remove();
  });
  buttons.forEach((button, index) => button.addEventListener("click", () => toggle(index)));
  rectangleRow.querySelector("button").addEventListener("click", (event) => {
    remove();
    // The button hides with the rectangle, so a keyboard user continues from the row above.
    if (event.detail === 0) buttons.at(-1).focus();
  });
  for (const button of units) {
    button.addEventListener("click", () => {
      unit = button.dataset.unit;
      for (const other of units) other.setAttribute("aria-pressed", String(other === button));
      render();
    });
  }
}

const MILLIMETRES = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** Three to four significant digits are enough to read, without trailing zeros. */
const short = (value) =>
  value.toLocaleString(locale, { maximumFractionDigits: value >= 100 ? 1 : value >= 1 ? 2 : 3 });

for (const calculator of document.querySelectorAll(".calculator")) {
  const field = (name) => calculator.querySelector(`[name="${name}"]`);
  const number = (name) => Number(field(name).value.trim().replace(",", "."));
  const length = (name) => number(name) * MILLIMETRES[field(`${name}-unit`).value];
  const valid = (...values) => values.every((value) => Number.isFinite(value) && value > 0);
  const show = (name, text) => {
    calculator.querySelector(`output[name="${name}"]`).textContent = text;
  };
  const both = (mm) => `${short(mm / 1000)} m = ${short(mm / 304.8)} ft`;
  const update = () => {
    const real = length("drawn") * number("ratio");
    show("real-result", valid(length("drawn"), number("ratio")) ? both(real) : "–");
    const drawing = length("real") / number("ratio-back");
    show(
      "drawn-result",
      valid(length("real"), number("ratio-back"))
        ? `${short(drawing)} mm = ${short(drawing / 25.4)} in`
        : "–",
    );
    const ratio = length("known-real") / length("known-drawn");
    show(
      "ratio-result",
      valid(length("known-real"), length("known-drawn")) ? `1:${short(ratio)}` : "–",
    );
  };
  calculator.addEventListener("input", update);
  update();
}
