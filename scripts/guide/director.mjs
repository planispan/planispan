/* global document, Image, window -- used in browser callbacks. */
// Records one help clip. The app runs in Chromium; the director clicks it for real and takes a
// still each time something changes, and the compositor turns the stills into frames with the
// pointer, the camera and the fades drawn on top. Nothing depends on how fast the machine is.
import { execFileSync, spawn } from "node:child_process";
import { pickerStyles, renderPicker } from "./filePicker.mjs";

export const WIDTH = 1440;
export const HEIGHT = 810;
const FPS = 30;
const SCALE = 2;
const FADE = 0.16;
const WHOLE = { x: WIDTH / 2, y: HEIGHT / 2, zoom: 1 };

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export class Director {
  constructor(page, theme) {
    this.page = page;
    this.theme = theme;
    this.time = 0;
    this.pointer = { x: WIDTH * 0.55, y: HEIGHT * 0.6 };
    this.view = WHOLE;
    this.stills = [];
    this.moves = [];
    this.clicks = [];
    this.cameras = [];
    this.marks = [];
    this.steps = [];
  }

  /** Records what the app shows now. `fade` blends it with the previous still. */
  async shoot({ fade = FADE, settle = 260 } = {}) {
    if (settle) await this.page.waitForTimeout(settle);
    const image = await this.page.screenshot({ type: "png" });
    this.stills.push({ at: this.time, fade, image: image.toString("base64") });
  }

  hold(seconds) {
    this.time += seconds;
  }

  /** Starts a step of the guide; the dialog seeks to these times. */
  step() {
    // A whole second, so the time beside the step is the one the clip jumps to.
    this.time = Math.ceil(this.time - 0.001);
    this.steps.push(this.time);
  }

  /** Center of a locator, or the point itself. `at` moves inside the element, from 0 to 1. */
  async point(target, at = [0.5, 0.5]) {
    if ("x" in target) return target;
    await target.waitFor({ state: "visible", timeout: 10_000 });
    const box = await target.boundingBox();
    return { x: box.x + box.width * at[0], y: box.y + box.height * at[1] };
  }

  async move(target, { seconds, at, hover = true } = {}) {
    const to = await this.point(target, at);
    const distance = Math.hypot(to.x - this.pointer.x, to.y - this.pointer.y);
    const duration = seconds ?? clamp(0.35 + distance / 1300, 0.4, 1.1);
    this.moves.push({ at: this.time, until: this.time + duration, from: this.pointer, to });
    this.pointer = to;
    this.time += duration;
    await this.page.mouse.move(to.x, to.y);
    if (hover) await this.shoot({ fade: 0.1, settle: 60 });
  }

  /** Presses the pointer where it is. */
  async press({ settle, count = 1 } = {}) {
    this.hold(0.12);
    this.clicks.push(this.time);
    await this.page.mouse.click(this.pointer.x, this.pointer.y, { clickCount: count });
    this.hold(0.1);
    await this.shoot({ settle });
  }

  async click(target, { at, settle, seconds } = {}) {
    await this.move(target, { at, seconds });
    await this.press({ settle });
  }

  /** Moves in a straight line while the app follows, such as a shape being drawn. */
  async follow(target, { seconds = 0.9, at, drag = false } = {}) {
    const to = await this.point(target, at);
    const from = this.pointer;
    const frames = Math.round(seconds * 15);
    this.moves.push({ at: this.time, until: this.time + seconds, from, to });
    if (drag) {
      this.clicks.push(this.time);
      await this.page.mouse.down();
    }
    for (let frame = 1; frame <= frames; frame += 1) {
      const t = ease(frame / frames);
      await this.page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
      this.time += seconds / frames;
      await this.shoot({ fade: 0, settle: 20 });
    }
    this.pointer = to;
    if (drag) {
      await this.page.mouse.up();
      await this.shoot();
    }
  }

  async type(text, { every = 0.07 } = {}) {
    for (const letter of text) {
      await this.page.keyboard.type(letter);
      this.time += every;
      await this.shoot({ fade: 0, settle: 20 });
    }
  }

  async key(name) {
    await this.page.keyboard.press(name);
    await this.shoot();
  }

  /** Frames the target, or the whole window again without one. */
  async camera(target, { zoom = 1.6, seconds = 0.9, at } = {}) {
    let to = WHOLE;
    if (target) {
      const { x, y } = await this.point(target, at);
      const [halfWidth, halfHeight] = [WIDTH / zoom / 2, HEIGHT / zoom / 2];
      to = {
        x: clamp(x, halfWidth, WIDTH - halfWidth),
        y: clamp(y, halfHeight, HEIGHT - halfHeight),
        zoom,
      };
    }
    this.cameras.push({ at: this.time, until: this.time + seconds, from: this.view, to });
    this.view = to;
  }

  /** Outlines an element for a while. */
  async mark(target, seconds = 2) {
    const box = "width" in target ? target : await target.boundingBox();
    this.marks.push({ at: this.time, until: this.time + seconds, box });
  }

  /**
   * Chooses files as a person would. The real dialog belongs to the system and cannot be
   * recorded, so a simplified one stands in for it. `open` presses the button that asks for them.
   */
  async chooseFile(open, { files, pick, path }) {
    const chooser = this.page.waitForEvent("filechooser");
    await open();
    const { setFiles } = await chooser.then((value) => ({
      setFiles: (file) => value.setFiles(file),
    }));
    await this.page.evaluate(renderPicker, { files, theme: this.theme, styles: pickerStyles });
    await this.shoot({ fade: 0.22, settle: 80 });
    this.hold(0.5);
    const picker = this.page.locator("[data-guide-picker]");
    await this.click(picker.getByText(pick, { exact: true }), { settle: 40 });
    this.hold(0.35);
    await this.move(picker.getByText("Open", { exact: true }), { hover: false });
    this.hold(0.12);
    this.clicks.push(this.time);
    this.hold(0.1);
    await this.page.evaluate(() => document.querySelector("[data-guide-picker]").remove());
    await setFiles(path);
  }

  /** Encodes the clip and its poster, which is its first frame. */
  async render(compositor, output) {
    const duration = Math.ceil(this.time);
    const { stills, moves, clicks, cameras, marks, theme } = this;
    await compositor.evaluate(startCompositor, {
      ...{ stills, moves, clicks, cameras, marks, theme },
      ...{ WIDTH, HEIGHT, SCALE, WHOLE },
    });
    const encoder = spawn(
      "ffmpeg",
      [
        ...["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-"],
        // Tagged as what they are, screen colors: without it browsers show another tone, and the
        // whole picture jumps when the clip replaces its poster.
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709",
        ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1"],
        ...["-c:v", "libx264", "-preset", "veryslow", "-crf", "23", "-g", "60"],
        ...["-movflags", "+faststart", `${output}.mp4`],
      ],
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    const closed = new Promise((resolve, reject) => {
      encoder.on("error", reject);
      encoder.on("close", (code) => (code ? reject(new Error(`ffmpeg: ${code}`)) : resolve()));
    });
    for (let frame = 0; frame < duration * FPS; frame += 1) {
      const data = await compositor.evaluate((t) => window.drawFrame(t), frame / FPS);
      if (!encoder.stdin.write(Buffer.from(data, "base64")))
        await new Promise((resolve) => encoder.stdin.once("drain", resolve));
    }
    encoder.stdin.end();
    await closed;
    // Taken from the clip itself, so nothing moves when playing replaces the poster. JPEG has
    // its own color matrix, and full color detail keeps the flat greys of the app exact.
    execFileSync("ffmpeg", [
      ...["-y", "-loglevel", "error", "-i", `${output}.mp4`, "-frames:v", "1"],
      ...["-vf", "scale=in_color_matrix=bt709:in_range=tv,format=gbrp,format=yuvj444p"],
      ...["-qmin", "1", "-q:v", "1", `${output}.jpg`],
    ]);
    return { duration, steps: this.steps };
  }
}

/** Runs in the browser: prepares `drawFrame(time)`, which returns one frame as base64 PNG. */
function startCompositor(options) {
  const { stills, moves, clicks, cameras, marks, theme, WIDTH, HEIGHT, SCALE, WHOLE } = options;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  const accent = theme === "dark" ? "134, 182, 196" : "44, 94, 107";
  // Only the stills on screen stay decoded: a clip has too many to hold all of them.
  const decoded = new Map();
  const imageAt = async (index) => {
    if (!decoded.has(index)) {
      const element = new Image();
      element.src = `data:image/png;base64,${stills[index].image}`;
      await element.decode();
      decoded.set(index, element);
      for (const key of decoded.keys()) if (key < index - 1) decoded.delete(key);
    }
    return decoded.get(index);
  };
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  const between = (list, time, keys, start) => {
    const item = list.findLast(({ at }) => at <= time);
    if (!item) return list[0]?.from ?? start;
    const t = ease(Math.min((time - item.at) / (item.until - item.at || 1), 1));
    return Object.fromEntries(
      keys.map((key) => [key, item.from[key] + (item.to[key] - item.from[key]) * t]),
    );
  };

  window.drawFrame = async (time) => {
    const view = between(cameras, time, ["x", "y", "zoom"], WHOLE);
    const left = view.x - WIDTH / view.zoom / 2;
    const top = view.y - HEIGHT / view.zoom / 2;
    const drawStill = (image) =>
      context.drawImage(
        image,
        ...[left * SCALE, top * SCALE, (WIDTH / view.zoom) * SCALE, (HEIGHT / view.zoom) * SCALE],
        ...[0, 0, WIDTH, HEIGHT],
      );
    const index = Math.max(
      stills.findLastIndex(({ at }) => at <= time + 1e-6),
      0,
    );
    const still = stills[index];
    const shown = still.fade && index ? Math.min((time - still.at) / still.fade, 1) : 1;
    context.globalAlpha = 1;
    drawStill(await imageAt(shown < 1 ? index - 1 : index));
    if (shown < 1) {
      context.globalAlpha = shown;
      drawStill(await imageAt(index));
      context.globalAlpha = 1;
    }

    context.save();
    context.scale(view.zoom, view.zoom);
    context.translate(-left, -top);
    for (const { at, until, box } of marks) {
      const alpha = Math.min((time - at) / 0.2, (until - time) / 0.2, 1);
      if (alpha <= 0) continue;
      context.strokeStyle = `rgba(${accent}, ${alpha})`;
      context.fillStyle = `rgba(${accent}, ${alpha * 0.08})`;
      context.lineWidth = 2;
      context.beginPath();
      context.roundRect(box.x - 6, box.y - 6, box.width + 12, box.height + 12, 6);
      context.fill();
      context.stroke();
    }
    const pointer = between(moves, time, ["x", "y"], { x: WIDTH / 2, y: HEIGHT / 2 });
    context.restore();

    // The pointer keeps its size while the camera moves.
    context.save();
    context.translate((pointer.x - left) * view.zoom, (pointer.y - top) * view.zoom);
    const press = clicks.findLast((at) => at <= time);
    const age = press === undefined ? 1 : (time - press) / 0.45;
    if (age < 1) {
      context.beginPath();
      context.arc(0, 0, 10 + 16 * age, 0, 2 * Math.PI);
      context.fillStyle = `rgba(${accent}, ${0.3 * (1 - age)})`;
      context.strokeStyle = `rgba(${accent}, ${1 - age})`;
      context.lineWidth = 2;
      context.fill();
      context.stroke();
    }
    const size = age < 0.4 ? 1.35 : 1.5;
    context.scale(size, size);
    context.beginPath();
    for (const [x, y] of [
      ...[
        [0, 0],
        [0, 17],
        [4.2, 13.2],
        [6.9, 19.4],
        [9.6, 18.2],
      ],
      ...[
        [6.9, 12.2],
        [12.4, 12.2],
      ],
    ])
      context.lineTo(x, y);
    context.closePath();
    context.shadowColor = "rgba(0, 0, 0, 0.35)";
    context.shadowBlur = 4;
    context.shadowOffsetY = 1;
    context.fillStyle = "#111113";
    context.fill();
    context.shadowColor = "transparent";
    context.strokeStyle = "#ffffff";
    context.lineWidth = 1.2;
    context.lineJoin = "round";
    context.stroke();
    context.restore();
    return canvas.toDataURL("image/png").split(",")[1];
  };
}
