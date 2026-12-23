/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HelpGuideDialog from "./HelpGuideDialog";
import { subscribeSettingsDialogRequests } from "./settingsDialogRequest";
import { ThemeProvider } from "./themeState";
import { chooseSelectOption } from "../components/ui/selectTestUtils";
import { stubDialogMethods, stubMatchMedia } from "../test/domTestUtils";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};
let play: ReturnType<typeof vi.spyOn>;
let load: ReturnType<typeof vi.spyOn>;

function video(): HTMLVideoElement {
  const element = document.querySelector("video");
  if (!element) throw new Error("Video was not rendered.");
  return element;
}

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Button ${text} was not rendered.`);
  return button;
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Button ${label} was not rendered.`);
  return button;
}

function setMediaDuration(seconds: number) {
  Object.defineProperty(video(), "duration", { configurable: true, value: seconds });
}

function render() {
  act(() =>
    root!.render(
      <ThemeProvider>
        <HelpGuideDialog onClose={vi.fn()} />
      </ThemeProvider>,
    ),
  );
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  restoreDialogMethods = stubDialogMethods();
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  root = null;
  container = null;
  vi.restoreAllMocks();
});

describe("HelpGuideDialog playback", () => {
  it("defers a step seek until metadata arrives and adopts the real duration", () => {
    render();
    const steps = document.querySelectorAll<HTMLButtonElement>("dialog ol button");

    act(() => steps[2]!.click());
    expect(video().currentTime).toBe(7);
    expect(video().preload).toBe("none");

    setMediaDuration(12.6);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));

    expect(video().currentTime).toBe(7);
    expect(document.querySelector<HTMLInputElement>('input[type="range"]')?.max).toBe("12.6");
    expect(document.querySelector("dialog")?.textContent).toContain("0:07 / 0:12");
  });

  it("switches to Replay at the media duration and restarts from the beginning", () => {
    render();
    setMediaDuration(12.6);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));

    video().currentTime = 12.6;
    act(() => video().dispatchEvent(new Event("timeupdate")));
    expect(buttonByText("Replay")).toBeTruthy();

    act(() => buttonByText("Replay").click());
    expect(video().currentTime).toBe(0);
    expect(play).toHaveBeenCalledOnce();
  });

  it("covers the video with its poster until it has drawn a frame", () => {
    let drawn = () => {};
    const element = HTMLVideoElement.prototype as { requestVideoFrameCallback?: unknown };
    const original = element.requestVideoFrameCallback;
    element.requestVideoFrameCallback = (callback: () => void) => {
      drawn = callback;
      return 1;
    };
    try {
      render();
      const cover = () => document.querySelector<HTMLImageElement>("dialog img");
      expect(cover()?.src).toBe(video().poster);
      act(() => video().dispatchEvent(new Event("play")));
      expect(cover()).not.toBeNull();
      act(() => drawn());
      expect(cover()).toBeNull();
    } finally {
      element.requestVideoFrameCallback = original;
    }
  });

  it("loads the media before applying a slider seek", () => {
    render();
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(slider, "5");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(video().preload).toBe("auto");
    expect(load).toHaveBeenCalledOnce();
    expect(video().currentTime).toBe(5);

    setMediaDuration(13);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));
    expect(video().currentTime).toBe(5);
  });

  it("reflects fullscreen state and exits fullscreen instead of closing on Escape", () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreen,
    });
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    try {
      render();
      const button = buttonByLabel("Enter fullscreen");
      expect(button.getAttribute("aria-pressed")).toBe("false");

      act(() => button.click());
      expect(requestFullscreen).toHaveBeenCalledOnce();

      fullscreenElement = video().closest("div");
      act(() => document.dispatchEvent(new Event("fullscreenchange")));
      expect(buttonByLabel("Exit fullscreen").getAttribute("aria-pressed")).toBe("true");

      act(() =>
        document
          .querySelector("dialog")!
          .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );

      expect(exitFullscreen).toHaveBeenCalledOnce();
      expect(document.querySelector("dialog[open]")).not.toBeNull();
    } finally {
      delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled;
      delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
      delete (document as { exitFullscreen?: () => Promise<void> }).exitFullscreen;
      delete (HTMLElement.prototype as { requestFullscreen?: () => Promise<void> })
        .requestFullscreen;
    }
  });
});

describe("HelpGuideDialog topics, recovery and actions", () => {
  const selectedTab = () => document.querySelector('[role="tab"][aria-selected="true"]')!;

  function press(key: string) {
    act(() => {
      selectedTab().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    expect(document.activeElement).toBe(selectedTab());
    return selectedTab().textContent;
  }

  async function click(button: HTMLButtonElement) {
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
  }

  const status = () => document.querySelector('[role="status"]')?.textContent;

  it("moves between topics with the keyboard and resets the lesson for each", () => {
    render();
    expect(press("ArrowLeft")).toBe("Export");
    expect(video().getAttribute("aria-label")).toBe("Share a takeoff");
    expect(press("ArrowRight")).toBe("Open");
    expect(press("End")).toBe("Export");
    expect(press("Home")).toBe("Open");
    act(() => document.querySelectorAll<HTMLButtonElement>("dialog ol button")[1]!.click());
    expect(press("ArrowRight")).toBe("Scale");
    expect(document.querySelector("dialog")?.textContent).toContain("0:00 / 0:14");
  });

  it("has a clip of the length it says for every topic, in both themes", () => {
    render();
    const tabs = document.querySelectorAll('[role="tab"]');
    for (let index = 0; index < tabs.length; index += 1) {
      const clip = /([a-z]+)-light\.mp4/.exec(video().src)![1]!;
      const said = document.querySelector<HTMLInputElement>('input[type="range"]')!.max;
      for (const theme of ["light", "dark"]) {
        const file = readFileSync(path.resolve("assets/guide", `${clip}-${theme}.mp4`));
        // The movie header holds the time scale and then the duration.
        const header = file.indexOf("mvhd") + 16;
        const seconds = file.readUInt32BE(header + 4) / file.readUInt32BE(header);
        expect(`${clip} ${Math.round(seconds)}`).toBe(`${clip} ${said}`);
      }
      press("ArrowRight");
    }
  });

  it("switches topic from the compact selector", () => {
    render();
    chooseSelectOption(buttonByLabel("Guide topic"), "Rates");
    expect(video().getAttribute("aria-label")).toBe("Price a floor finish");
    expect(selectedTab().textContent).toBe("Rates");
  });

  it("pauses a playing video instead of starting it again", async () => {
    render();
    Object.defineProperty(video(), "paused", { configurable: true, value: false });
    act(() => video().dispatchEvent(new Event("play")));
    await click(buttonByText("Pause"));
    expect(video().pause).toHaveBeenCalledOnce();
    expect(play).not.toHaveBeenCalled();
    act(() => video().dispatchEvent(new Event("pause")));
    expect(buttonByText("Play")).toBeTruthy();
  });

  it("reports a failed playback, but not an interrupted one, and reloads on retry", async () => {
    render();
    play.mockRejectedValueOnce(new DOMException("interrupted", "AbortError"));
    await click(buttonByText("Play"));
    expect(status()).toBeUndefined();

    play.mockRejectedValueOnce(new DOMException("offline", "NotSupportedError"));
    await click(buttonByText("Play"));
    expect(status()).toContain("Video unavailable.");

    load.mockClear();
    await click(buttonByText("Play"));
    expect(load).toHaveBeenCalledOnce();
    expect(status()).toBeUndefined();
  });

  it("offers Replay when the video ends", () => {
    render();
    setMediaDuration(13);
    act(() => video().dispatchEvent(new Event("ended")));
    expect(buttonByText("Replay")).toBeTruthy();
    expect(document.querySelector("dialog")?.textContent).toContain("0:13 / 0:13");
  });

  it("closes itself before asking for the shortcut settings, and closes on Escape", () => {
    const calls: unknown[] = [];
    const onClose = vi.fn(() => calls.push("close"));
    const unsubscribe = subscribeSettingsDialogRequests((section) => calls.push(section));
    try {
      act(() =>
        root!.render(
          <ThemeProvider>
            <HelpGuideDialog onClose={onClose} />
          </ThemeProvider>,
        ),
      );
      act(() => buttonByText("Keyboard shortcuts").click());
      expect(calls).toEqual(["close", "shortcuts"]);

      onClose.mockClear();
      act(() => {
        document
          .querySelector("dialog")!
          .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
  });
});
