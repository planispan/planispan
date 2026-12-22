import {
  hslToRgb,
  hsvToRgb,
  normalizeHexColor,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
  type HsvColor,
} from "../../utils/colorConversion";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { hexToRgb } from "../../utils/cloudColors";
import { contrastAgainstWhite, MEASUREMENT_COLOR_PALETTE } from "../../utils/measurementStyle";
import { IconButton } from "./IconButton";
import { Input } from "./Input";
import styles from "./ColorPicker.module.css";

type ColorInputMode = "hex" | "rgb" | "hsl";

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<EyeDropperResult> };
}

function getEyeDropper(): EyeDropperConstructor | null {
  if (typeof window === "undefined" || !("EyeDropper" in window)) return null;
  const candidate = (window as unknown as { EyeDropper?: unknown }).EyeDropper;
  return typeof candidate === "function" ? (candidate as EyeDropperConstructor) : null;
}

function EyedropperIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="m11.5 5.5 3 3M13.25 3.75a2.12 2.12 0 0 1 3 3l-2.5 2.5-3-3 2.5-2.5ZM10.75 6.25l-6 6-.75 3.75 3.75-.75 6-6" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M10 3.5 17 16H3L10 3.5Z" />
      <path d="M10 8v4M10 14h.01" />
    </svg>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeHsvFromHex(hex: string): HsvColor {
  const normalized = normalizeHexColor(hex) ?? "#258a88";
  return rgbToHsv(hexToRgb(normalized));
}

export interface ColorPickerProps {
  /** Current `#rrggbb` color. */
  value: string;
  /** Optional starting color shown on the left side of the comparison swatch. */
  previousValue?: string;
  /** Quick swatches currently used elsewhere in the project. */
  projectColors?: readonly string[];
  /** Label describing what is being colored. */
  label?: string;
  disabled?: boolean;
  /** Called continuously while dragging the HSV plane or Hue slider (no Undo step). */
  onPreview?: (hex: string) => void;
  /** Called once when a color choice is confirmed (1 Undo step). */
  onCommit: (hex: string) => void;
  /** Optional extra footer controls (e.g. "Apply style to…"). */
  footer?: ReactNode;
}

export function ColorPicker({
  value,
  previousValue,
  projectColors,
  label = "Color",
  disabled = false,
  onPreview,
  onCommit,
  footer,
}: ColorPickerProps) {
  const normalizedValue = normalizeHexColor(value) ?? "#258a88";
  const [baseline] = useState(() => normalizeHexColor(previousValue ?? value) ?? normalizedValue);
  const [hsv, setHsv] = useState<HsvColor>(() => safeHsvFromHex(normalizedValue));
  const [lastExternal, setLastExternal] = useState(normalizedValue);
  const [mode, setMode] = useState<ColorInputMode>("hex");
  const [hexDraft, setHexDraft] = useState(normalizedValue);
  const [hexInvalid, setHexInvalid] = useState(false);
  // Text of the RGB/HSL field being edited, plus the color it started from.
  const [channelDraft, setChannelDraft] = useState<{
    channel: string;
    text: string;
    start: HsvColor;
  } | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef<"sv" | "hue" | null>(null);
  const latestHexRef = useRef(normalizedValue);
  const previewRafRef = useRef<number | null>(null);
  const pendingPreviewRef = useRef<string | null>(null);
  // Color typed or keyed but not confirmed yet; `base` is the value it was edited from.
  const pendingCommitRef = useRef<{ hex: string; base: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const eyeDropperCtor = getEyeDropper();

  // Keep local state in sync when an external change updates `value` outside a drag.
  if (normalizedValue !== lastExternal && !isDragging) {
    setLastExternal(normalizedValue);
    setHsv(safeHsvFromHex(normalizedValue));
    setHexDraft(normalizedValue);
    setHexInvalid(false);
    setChannelDraft(null);
  }

  const currentRgb = hsvToRgb(hsv);
  const currentHex = rgbToHex(currentRgb);
  useEffect(() => {
    latestHexRef.current = currentHex;
  }, [currentHex]);

  useEffect(() => {
    return () => {
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
    };
  }, []);

  function schedulePreview(hex: string) {
    if (!onPreview) return;
    pendingPreviewRef.current = hex;
    if (previewRafRef.current !== null) return;
    previewRafRef.current = window.requestAnimationFrame(() => {
      previewRafRef.current = null;
      const queued = pendingPreviewRef.current;
      pendingPreviewRef.current = null;
      if (queued !== null) onPreview(queued);
    });
  }

  function cancelPreview() {
    pendingPreviewRef.current = null;
    if (previewRafRef.current !== null) {
      window.cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
  }
  function setPendingCommit(hex: string) {
    pendingCommitRef.current = { hex, base: normalizedValue };
  }

  function commitPending() {
    const pending = pendingCommitRef.current;
    pendingCommitRef.current = null;
    // Nothing edited, edited back to the start, or `value` changed underneath the edit.
    if (!pending || pending.base !== normalizedValue || pending.hex === pending.base) return;
    cancelPreview();
    onCommit(pending.hex);
  }

  // A press outside (Popover dismissal, dialog Done) can unmount the field before it blurs.
  // `window` capture runs ahead of the Popover's `document` listener; Escape never gets here.
  useEffect(() => {
    function handlePointerDown(event: globalThis.PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) commitPending();
    }
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () => window.removeEventListener("pointerdown", handlePointerDown, true);
  });

  const currentHsl = rgbToHsl(currentRgb);
  const contrast = contrastAgainstWhite(currentHex);
  const lowContrast = contrast < 2;

  function applyHsv(next: HsvColor, commit: boolean) {
    pendingCommitRef.current = null;
    setHsv(next);
    const hex = rgbToHex(hsvToRgb(next));
    latestHexRef.current = hex;
    setHexDraft(hex);
    setHexInvalid(false);
    if (commit) {
      cancelPreview();
      onCommit(hex);
    } else {
      schedulePreview(hex);
    }
  }

  function applyHexImmediate(raw: string) {
    const normalized = normalizeHexColor(raw);
    if (!normalized) {
      setHexInvalid(true);
      return;
    }
    pendingCommitRef.current = null;
    setHsv(safeHsvFromHex(normalized));
    setHexDraft(normalized);
    setHexInvalid(false);
    latestHexRef.current = normalized;
    cancelPreview();
    onCommit(normalized);
  }

  function confirmHexDraft() {
    const normalized = normalizeHexColor(hexDraft);
    if (normalized) setHexDraft(normalized);
    setHexInvalid(!normalized);
    commitPending();
  }

  function editChannel(channel: string, text: string, toHex: (value: number) => string) {
    const start = channelDraft?.channel === channel ? channelDraft.start : hsv;
    setChannelDraft({ channel, text, start });
    const parsed = text.trim() === "" ? NaN : Number(text);
    const valid = Number.isFinite(parsed);
    const hex = valid ? toHex(parsed) : rgbToHex(hsvToRgb(start));
    applyHsv(valid ? safeHsvFromHex(hex) : start, false);
    if (valid) setPendingCommit(hex);
  }

  function confirmChannel() {
    setChannelDraft(null);
    commitPending();
  }

  function handleChannelKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    confirmChannel();
  }

  function updateSvFromPointer(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const rect = svRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const s = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1);
    applyHsv({ h: hsv.h, s, v }, commit);
  }

  function updateHueFromPointer(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const rect = hueRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const h = clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360;
    applyHsv({ h, s: hsv.s, v: hsv.v }, commit);
  }

  function handleSvKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    const step = event.shiftKey ? 0.05 : 0.01;
    let next: HsvColor | null = null;
    if (event.key === "ArrowLeft") next = { ...hsv, s: clamp(hsv.s - step, 0, 1) };
    else if (event.key === "ArrowRight") next = { ...hsv, s: clamp(hsv.s + step, 0, 1) };
    else if (event.key === "ArrowUp") next = { ...hsv, v: clamp(hsv.v + step, 0, 1) };
    else if (event.key === "ArrowDown") next = { ...hsv, v: clamp(hsv.v - step, 0, 1) };
    else if (event.key === "Enter") {
      event.preventDefault();
      commitPending();
      return;
    }
    if (!next) return;
    event.preventDefault();
    applyHsv(next, false);
    setPendingCommit(rgbToHex(hsvToRgb(next)));
  }

  function handleHueKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    const step = event.shiftKey ? 15 : 2;
    let nextHue: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextHue = (hsv.h - step + 360) % 360;
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextHue = (hsv.h + step) % 360;
    } else if (event.key === "Home") {
      nextHue = 0;
    } else if (event.key === "End") {
      nextHue = 359;
    } else if (event.key === "Enter") {
      event.preventDefault();
      commitPending();
      return;
    }
    if (nextHue === null) return;
    event.preventDefault();
    const next = { ...hsv, h: nextHue };
    applyHsv(next, false);
    setPendingCommit(rgbToHex(hsvToRgb(next)));
  }

  // Held keys preview on every repeat; releasing the key confirms once.
  function handleSliderKeyUp(event: KeyboardEvent<HTMLDivElement>) {
    if (/^(Arrow|Home$|End$)/.test(event.key)) commitPending();
  }

  async function pickFromScreen() {
    if (!eyeDropperCtor || disabled) return;
    try {
      const result = await new eyeDropperCtor().open();
      if (result?.sRGBHex) applyHexImmediate(result.sRGBHex);
    } catch {
      // User dismissed EyeDropper (Escape).
    }
  }

  const pureHueHex = rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
  const uniqueProjectColors = (projectColors ?? []).filter(
    (entry) => !MEASUREMENT_COLOR_PALETTE.some((preset) => preset.value === entry),
  );

  return (
    <div ref={rootRef} className={styles.picker} role="group" aria-label={label}>
      <div className={styles.visualGroup}>
        <div
          ref={svRef}
          className={styles.svPlane}
          tabIndex={disabled ? -1 : 0}
          role="slider"
          aria-label="Saturation and brightness"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(hsv.s * 100)}
          aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
          style={{
            backgroundColor: pureHueHex,
            backgroundImage:
              "linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent)",
          }}
          onKeyDown={handleSvKeyDown}
          onKeyUp={handleSliderKeyUp}
          onBlur={commitPending}
          onPointerDown={(event) => {
            if (disabled) return;
            event.preventDefault();
            draggingRef.current = "sv";
            setIsDragging(true);
            event.currentTarget.setPointerCapture?.(event.pointerId);
            updateSvFromPointer(event, false);
          }}
          onPointerMove={(event) => {
            if (draggingRef.current !== "sv") return;
            updateSvFromPointer(event, false);
          }}
          onPointerUp={(event) => {
            if (draggingRef.current !== "sv") return;
            draggingRef.current = null;
            setIsDragging(false);
            event.currentTarget.releasePointerCapture?.(event.pointerId);
            updateSvFromPointer(event, true);
          }}
          onPointerCancel={() => {
            if (draggingRef.current !== "sv") return;
            draggingRef.current = null;
            setIsDragging(false);
            cancelPreview();
            onCommit(latestHexRef.current);
          }}
        >
          <span
            className={styles.svThumb}
            aria-hidden="true"
            style={{
              left: `${hsv.s * 100}%`,
              top: `${(1 - hsv.v) * 100}%`,
              backgroundColor: currentHex,
            }}
          />
        </div>

        <div className={styles.hueRow}>
          <div
            ref={hueRef}
            className={styles.hueTrack}
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label="Hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            onKeyDown={handleHueKeyDown}
            onKeyUp={handleSliderKeyUp}
            onBlur={commitPending}
            onPointerDown={(event) => {
              if (disabled) return;
              event.preventDefault();
              draggingRef.current = "hue";
              setIsDragging(true);
              event.currentTarget.setPointerCapture?.(event.pointerId);
              updateHueFromPointer(event, false);
            }}
            onPointerMove={(event) => {
              if (draggingRef.current !== "hue") return;
              updateHueFromPointer(event, false);
            }}
            onPointerUp={(event) => {
              if (draggingRef.current !== "hue") return;
              draggingRef.current = null;
              setIsDragging(false);
              event.currentTarget.releasePointerCapture?.(event.pointerId);
              updateHueFromPointer(event, true);
            }}
            onPointerCancel={() => {
              if (draggingRef.current !== "hue") return;
              draggingRef.current = null;
              setIsDragging(false);
              cancelPreview();
              onCommit(latestHexRef.current);
            }}
          >
            <span
              className={styles.hueThumb}
              aria-hidden="true"
              style={{
                left: `${(hsv.h / 360) * 100}%`,
                backgroundColor: pureHueHex,
              }}
            />
          </div>
          {eyeDropperCtor && (
            <IconButton
              icon={<EyedropperIcon />}
              aria-label="Pick color from plan"
              tooltip="Pick color from plan"
              disabled={disabled}
              onClick={() => void pickFromScreen()}
            />
          )}
        </div>
      </div>

      <div className={styles.fieldsGroup}>
        <div className={styles.compareRow}>
          <div
            className={styles.compareSwatch}
            aria-label={`Previous ${baseline}, new ${currentHex}`}
          >
            <span
              className={styles.compareHalf}
              title={`Previous: ${baseline}`}
              style={{ backgroundColor: baseline }}
            />
            <span
              className={styles.compareHalf}
              title={`New: ${currentHex}`}
              style={{ backgroundColor: currentHex }}
            />
          </div>
          <div className={styles.modeTabs} role="group" aria-label="Color format">
            {(["hex", "rgb", "hsl"] as const).map((candidate) => (
              <button
                key={candidate}
                type="button"
                className={styles.modeTab}
                aria-pressed={mode === candidate}
                onClick={() => setMode(candidate)}
              >
                {candidate.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.fieldsSlot}>
          {mode === "hex" && (
            <label className={styles.channelField}>
              <span
                className={[styles.channelLabel, hexInvalid ? styles.channelLabelInvalid : ""]
                  .filter(Boolean)
                  .join(" ")}
              >
                {hexInvalid ? "HEX — enter #rrggbb" : "HEX"}
              </span>
              <Input
                aria-label="Hex color"
                aria-invalid={hexInvalid || undefined}
                className={[styles.channelInput, hexInvalid ? styles.hexInputInvalid : ""]
                  .filter(Boolean)
                  .join(" ")}
                value={hexDraft}
                disabled={disabled}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => {
                  const raw = event.target.value;
                  setHexDraft(raw);
                  const normalized = normalizeHexColor(raw);
                  if (normalized) {
                    setHexInvalid(false);
                    setHsv(safeHsvFromHex(normalized));
                    latestHexRef.current = normalized;
                    schedulePreview(normalized);
                    setPendingCommit(normalized);
                  } else {
                    pendingCommitRef.current = null;
                  }
                }}
                onBlur={confirmHexDraft}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  confirmHexDraft();
                }}
              />
            </label>
          )}

          {mode === "rgb" && (
            <div className={styles.inputGrid}>
              {(
                [
                  ["r", "R", currentRgb.r],
                  ["g", "G", currentRgb.g],
                  ["b", "B", currentRgb.b],
                ] as const
              ).map(([channel, caption, channelValue]) => (
                <label key={channel} className={styles.channelField}>
                  <span className={styles.channelLabel}>{caption}</span>
                  <Input
                    type="number"
                    min={0}
                    max={255}
                    aria-label={caption}
                    className={styles.channelInput}
                    value={
                      channelDraft?.channel === channel ? channelDraft.text : String(channelValue)
                    }
                    disabled={disabled}
                    onChange={(event) =>
                      editChannel(channel, event.target.value, (parsed) => {
                        const next = {
                          ...currentRgb,
                          [channel]: clamp(Math.round(parsed), 0, 255),
                        };
                        return rgbToHex(next);
                      })
                    }
                    onBlur={confirmChannel}
                    onKeyDown={handleChannelKeyDown}
                  />
                </label>
              ))}
            </div>
          )}

          {mode === "hsl" && (
            <div className={styles.inputGrid}>
              {(
                [
                  ["h", "H", currentHsl.h, 360],
                  ["s", "S%", currentHsl.s, 100],
                  ["l", "L%", currentHsl.l, 100],
                ] as const
              ).map(([channel, caption, channelValue, max]) => (
                <label key={channel} className={styles.channelField}>
                  <span className={styles.channelLabel}>{caption}</span>
                  <Input
                    type="number"
                    min={0}
                    max={max}
                    aria-label={caption}
                    className={styles.channelInput}
                    value={
                      channelDraft?.channel === channel ? channelDraft.text : String(channelValue)
                    }
                    disabled={disabled}
                    onChange={(event) =>
                      editChannel(channel, event.target.value, (parsed) => {
                        const next = {
                          ...currentHsl,
                          [channel]: clamp(Math.round(parsed), 0, max),
                        };
                        return rgbToHex(hslToRgb(next));
                      })
                    }
                    onBlur={confirmChannel}
                    onKeyDown={handleChannelKeyDown}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className={styles.paletteGroup}>
        <div className={styles.paletteHeader}>
          <span className={styles.paletteLabel}>Palette</span>
          {lowContrast && (
            <span className={styles.warningInline} role="status">
              <WarningIcon />
              <span>Low contrast {contrast.toFixed(1)}:1</span>
            </span>
          )}
        </div>
        <div className={styles.swatches} role="radiogroup" aria-label="Preset colors">
          {MEASUREMENT_COLOR_PALETTE.map((entry) => {
            const checked = entry.value === currentHex;
            return (
              <button
                key={entry.value}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={entry.label}
                title={entry.label}
                disabled={disabled}
                className={styles.swatch}
                style={{ backgroundColor: entry.value }}
                onClick={() => applyHexImmediate(entry.value)}
              />
            );
          })}
        </div>
      </div>

      {uniqueProjectColors.length > 0 && (
        <div className={styles.paletteGroup}>
          <span className={styles.paletteLabel}>In this project</span>
          <div className={styles.swatches} role="group" aria-label="Project colors">
            {uniqueProjectColors.map((entry) => (
              <button
                key={entry}
                type="button"
                aria-label={`Use ${entry}`}
                title={entry}
                disabled={disabled}
                className={styles.swatch}
                style={{ backgroundColor: entry }}
                onClick={() => applyHexImmediate(entry)}
              />
            ))}
          </div>
        </div>
      )}

      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}
