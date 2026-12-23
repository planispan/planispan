import { useEffect, useId, useState, useRef } from "react";
import {
  Button,
  CollapseIcon,
  Dialog,
  ExpandIcon,
  IconButton,
  ScaleCheckIcon,
  Select,
} from "../components/ui";
import { requestSettingsDialog } from "./settingsDialogRequest";
import { preloadSettingsDialog } from "./SettingsButton";
import { useTheme } from "./themeState";
import styles from "./HelpGuideDialog.module.css";

const topics = [
  {
    id: "open",
    label: "Open",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M2.5 15.5v-11h5l2 2.5h8v8.5z" />
      </svg>
    ),
    title: "Open a plan",
    duration: 13,
    steps: [
      [
        0,
        "Choose Open PDF",
        "On the start screen, click Open PDF. You can also drop the file anywhere on the page.",
      ],
      [
        3,
        "Pick your drawing",
        "Choose the file in the window of your system. It stays on this device: nothing is uploaded.",
      ],
      [
        7,
        "Find the sheet",
        "Use the arrows in the bottom toolbar to reach the floor plan. Pages shows every sheet at once.",
      ],
    ],
    tip: "No plan at hand? Try a sample opens a finished project you can change freely.",
  },
  {
    id: "scale",
    label: "Scale",
    icon: <ScaleCheckIcon />,
    title: "Set a drawing scale",
    duration: 14,
    steps: [
      [0, "Find the printed ratio", "On this floor plan the drawing title says 1:50."],
      [4, "Match the drawing", "In Scales, click Add scale and choose 1:50 under Standard ratios."],
      [
        8,
        "Check the active scale",
        "Look for Active beside the new scale. The ruler beside it measures a known distance to check it.",
      ],
    ],
    tip: "No printed scale? Choose Uniform and mark both ends of a known distance. Enter its real length.",
  },
  {
    id: "measure",
    label: "Measure",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M7 4h6M16 7v6M13 16H7M4 13V7M2.5 2.5h3v3h-3zM14.5 2.5h3v3h-3zM14.5 14.5h3v3h-3zM2.5 14.5h3v3h-3z" />
      </svg>
    ),
    title: "Measure a room",
    duration: 12,
    steps: [
      [
        0,
        "Choose Rectangle",
        "With the scale active, select the rectangle tool to the left of the plan.",
      ],
      [
        3,
        "Mark the inside corners",
        "Click the top left corner, then the opposite corner. Follow the inside edges of the walls.",
      ],
      [
        7,
        "Read the label",
        "The kitchen has a perimeter (P) of 17.98 m and an area (A) of 18.76 m².",
      ],
    ],
    tip: "For an irregular room, use Polygon. Click each corner, then click the first point to close the shape.",
  },
  {
    id: "subtract",
    label: "Subtract",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M3 3h14v14H3zM11 3v6h6" />
      </svg>
    ),
    title: "Take a zone out of an area",
    duration: 12,
    steps: [
      [0, "Select the area", "Click the measured room. Its controls appear above the plan."],
      [
        3,
        "Choose Subtract area",
        "Pick the shape of the zone to take out: Polygon, Rectangle or Ellipse.",
      ],
      [
        6,
        "Draw the zone",
        "It may cross the edge: only the part inside counts. The kitchen goes from 18.76 to 17.25 m².",
      ],
    ],
    tip: "A zone inside the area becomes an opening. Remove it later under Details, in Cutouts.",
  },
  {
    id: "count",
    label: "Count",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM10 6.5v7M6.5 10h7" />
      </svg>
    ),
    title: "Count repeated symbols",
    duration: 14,
    steps: [
      [
        0,
        "Choose Find similar",
        "Select the count tool, then the magnifying glass in its controls.",
      ],
      [4, "Box one symbol", "Drag a box around one tree. Every match on the sheet is outlined."],
      [
        8,
        "Add the matches",
        "Click Add 5 items. Then click any symbol the search left out, such as the tree under the dashed line.",
      ],
    ],
    tip: "Lower Similarity to find more matches. Click an outline to leave that one out.",
  },
  {
    id: "markups",
    label: "Markups",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M3 3.5h14v10h-7L6.5 17v-3.5H3zM6.5 7h7M6.5 10h4" />
      </svg>
    ),
    title: "Leave a note on the plan",
    duration: 16,
    steps: [
      [
        0,
        "Choose Markup",
        "Select the last tool on the left, then Callout in the controls above the plan.",
      ],
      [
        4,
        "Point and write",
        "Click what the note is about, click where it goes, and type. Click the plan to finish.",
      ],
      [
        10,
        "Stamp the sheet",
        "Choose Markup again, then Stamp, and click the plan. To place several, turn on Keep adding.",
      ],
    ],
    tip: "Markups never count in the takeoff. They are saved with the project and drawn in the annotated PDF.",
  },
  {
    id: "takeoff",
    label: "Takeoff",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M3 16.5h14M4 13V9h2v4zM9 13V3h2v10zM14 13V6h2v7z" />
      </svg>
    ),
    title: "Trace a project total",
    duration: 12,
    steps: [
      [0, "Open Takeoff", "From the menu above the scales, choose Takeoff."],
      [
        4,
        "Review quantities",
        "Check the totals across all sheets. Choose Open full workspace to see the full breakdown.",
      ],
      [
        8,
        "Expand Living",
        "Under House, expand the Living row to see which measurements contribute to its totals.",
      ],
    ],
    tip: "A hidden measurement still counts. Check Unclassified for measurements that need a group.",
  },
  {
    id: "rates",
    label: "Rates",
    icon: (
      <svg viewBox="0 0 20 20">
        <rect x="4" y="2.5" width="12" height="15" rx="1.5" />
        <path d="M7 6h6M7 10h.1M10 10h.1M13 10h.1M7 13.5h.1M10 13.5h.1M13 13.5h.1" />
      </svg>
    ),
    title: "Price a floor finish",
    duration: 14,
    steps: [
      [
        0,
        "Pick a group",
        "In Takeoff, click Manage classifications beside House. Choose Set rates on the Living row.",
      ],
      [
        5,
        "Set a unit price",
        "Enter 25, keep m² and Area, then choose Euro (EUR) for the project currency.",
      ],
      [
        10,
        "Save the rate",
        "Click Save. The Living row now shows 25.00 EUR/m². Its cost updates as the area changes.",
      ],
    ],
    tip: "To include another room, select its measurement and assign Living under House in Details.",
  },
  {
    id: "compare",
    label: "Compare",
    icon: (
      <svg viewBox="0 0 20 20">
        <rect x="2.5" y="2.5" width="10" height="10" rx="1" />
        <rect x="7.5" y="7.5" width="10" height="10" rx="1" />
      </svg>
    ),
    title: "Spot a revision",
    duration: 13,
    steps: [
      [
        0,
        "Start with the latest plan",
        "Open the sheet you want to check. Click View in the bottom toolbar.",
      ],
      [
        3,
        "Load the earlier revision",
        "Choose Compare with another PDF and pick the older file. Match the sheet in the page menu.",
      ],
      [
        8,
        "Read the changes",
        "Removed marks the old study in red. Added marks the new kitchen wall in green. The rest is grey.",
      ],
    ],
    tip: "If the plans are offset, choose Align. Pick the same corner on the earlier plan and then on the current one.",
  },
  {
    id: "export",
    label: "Export",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M10 2.5v10M6 8.5l4 4 4-4M3 12v4.5h14V12" />
      </svg>
    ),
    title: "Share a takeoff",
    duration: 11,
    steps: [
      [
        0,
        "Choose a format",
        "Click Export. Keep CSV and Measurements to get one row per measurement.",
      ],
      [
        4,
        "Include a summary",
        "Under Takeoff summaries, select Project totals. This adds a second CSV with the overall quantities.",
      ],
      [
        7,
        "Download both files",
        "Click Export ZIP. Unzip the download to open the two tables in a spreadsheet.",
      ],
    ],
    tip: "Choose Annotated PDF to share the marked plan. For an editable copy, export a project backup from the save menu.",
  },
] as const;

type Topic = (typeof topics)[number];
// Recorded by scripts/guide/record.mjs, which prints when each step starts.
const posterUrl = (clip: string) => new URL(`../../assets/guide/${clip}.jpg`, import.meta.url).href;
const timestamp = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

function Lesson({ topic, clip }: { topic: Topic; clip: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState<number>(topic.duration);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** Whether the video has drawn a frame. Browsers drop the poster earlier, which flickers. */
  const [painted, setPainted] = useState(false);
  const finished = time >= duration;
  const active = topic.steps.filter(([start]) => time >= start).length - 1;
  const action = playing && !finished ? "Pause" : finished ? "Replay" : "Play";

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function play(start?: number) {
    const node = video.current;
    if (!node) return;
    if (start === undefined && !node.paused && !finished) {
      node.pause();
      return;
    }
    if (start === undefined && (node.ended || finished)) start = 0;
    const reloading = failed;
    if (reloading) {
      setFailed(false);
      node.load();
    }
    if (start !== undefined) {
      setTime(start);
      pendingSeek.current = start;
      // Ignored before metadata arrives; onLoadedMetadata applies it again.
      node.currentTime = start;
      if (node.readyState > 0) pendingSeek.current = null;
      else if (!reloading) node.load();
    }
    void node.play().catch((error: Error) => {
      if (error.name !== "AbortError") setFailed(true);
    });
  }

  function seek(next: number) {
    setTime(next);
    const node = video.current;
    if (!node) return;
    pendingSeek.current = next;
    node.currentTime = next;
    if (node.readyState > 0) {
      pendingSeek.current = null;
    } else if (node.preload !== "auto" || failed) {
      node.preload = "auto";
      node.load();
    }
  }

  return (
    <>
      <div ref={player} className={styles.player}>
        <button
          type="button"
          className={styles.screen}
          aria-label={action + " " + topic.label}
          tabIndex={-1}
          onClick={() => play()}
        >
          <video
            ref={video}
            aria-label={topic.title}
            playsInline
            muted
            preload="none"
            poster={posterUrl(clip)}
            src={new URL(`../../assets/guide/${clip}.mp4`, import.meta.url).href}
            onError={() => setFailed(true)}
            onLoadedMetadata={(event) => {
              const node = event.currentTarget;
              setFailed(false);
              setDuration(
                Number.isFinite(node.duration) && node.duration > 0
                  ? node.duration
                  : topic.duration,
              );
              const seek = pendingSeek.current;
              if (seek !== null) {
                pendingSeek.current = null;
                node.currentTime = seek;
                setTime(seek);
              }
            }}
            onPlay={(event) => {
              setPlaying(true);
              event.currentTarget.requestVideoFrameCallback?.(() => setPainted(true));
            }}
            onPause={() => setPlaying(false)}
            onEnded={(event) => {
              setPlaying(false);
              setTime(event.currentTarget.duration || duration);
            }}
            onTimeUpdate={(e) => {
              setTime(e.currentTarget.currentTime);
              if (e.currentTarget.currentTime > 0) setPainted(true);
            }}
          />
          {!painted && <img className={styles.cover} src={posterUrl(clip)} alt="" />}
        </button>
        <div className={styles.controls}>
          <Button size="compact" variant="ghost" onClick={() => play()}>
            <span className={styles.playback}>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                {action === "Replay" ? (
                  <path
                    d="M4 4v5h5M4 9a6.5 6.5 0 1 1 1.4 5"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <path
                    fill="currentColor"
                    d={playing ? "M5 4h3v12H5zM12 4h3v12h-3z" : "M5 3l11 7-11 7z"}
                  />
                )}
              </svg>
              {action}
            </span>
          </Button>
          <input
            type="range"
            min="0"
            max={duration}
            step="0.1"
            value={time}
            aria-label="Video position"
            aria-valuetext={timestamp(time)}
            onChange={(e) => seek(e.target.valueAsNumber)}
          />
          <span>
            {timestamp(time)} / {timestamp(duration)}
          </span>
          {document.fullscreenEnabled && (
            <IconButton
              quiet
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              tooltip={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              pressed={fullscreen}
              icon={fullscreen ? <CollapseIcon /> : <ExpandIcon />}
              onClick={() => {
                void (
                  document.fullscreenElement
                    ? document.exitFullscreen()
                    : player.current?.requestFullscreen()
                )?.catch(() => undefined);
              }}
            />
          )}
        </div>
        {failed && (
          <p role="status">Video unavailable. Follow the steps or try again when connected.</p>
        )}
      </div>
      <div className={styles.instructions}>
        <h3>{topic.title}</h3>
        <ol>
          {topic.steps.map(([start, title, text], i) => (
            <li key={start}>
              <button
                type="button"
                aria-current={active === i ? "step" : undefined}
                onClick={() => play(start)}
              >
                <span className={styles.number}>{i + 1}</span>
                <strong>{title}</strong>
                <span className={styles.time}>{timestamp(start)}</span>
                <span className={styles.detail}>{text}</span>
              </button>
            </li>
          ))}
        </ol>
        <p>{topic.tip}</p>
      </div>
    </>
  );
}

export default function HelpGuideDialog({
  initialTopic,
  onClose,
}: {
  /** The id of the topic shown first; the first one when omitted. */
  initialTopic?: string;
  onClose: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      topics.findIndex((candidate) => candidate.id === initialTopic),
    ),
  );
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const topic = topics[index]!;
  const clip = topic.id + "-" + resolvedTheme;
  return (
    <Dialog
      open
      size="large"
      title="Help & getting started"
      className={styles.dialog}
      bodyClassName={styles.body}
      onClose={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else onClose();
      }}
      actions={
        <>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/blob/main/docs/user-guide.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            User guide
          </a>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/discussions/1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Feedback
          </a>
          <Button
            size="compact"
            variant="ghost"
            onPointerEnter={preloadSettingsDialog}
            onFocus={preloadSettingsDialog}
            onClick={() => {
              onClose();
              requestSettingsDialog("shortcuts");
            }}
          >
            Keyboard shortcuts
          </Button>
          <Button size="compact" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div
        role="tablist"
        aria-label="Guide topics"
        className={styles.tabs}
        onKeyDown={(event) => {
          const last = topics.length - 1;
          const next =
            event.key === "ArrowRight"
              ? (index + 1) % topics.length
              : event.key === "ArrowLeft"
                ? (index + last) % topics.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? last
                    : null;
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          setIndex(next);
          tabs.current[next]?.focus();
        }}
      >
        {topics.map(({ label, icon }, i) => (
          <button
            type="button"
            ref={(el) => {
              tabs.current[i] = el;
            }}
            role="tab"
            id={id + i}
            key={label}
            aria-controls={id}
            aria-selected={index === i}
            tabIndex={index === i ? 0 : -1}
            onPointerEnter={() => {
              // So the picture is ready when the topic opens.
              new Image().src = posterUrl(topics[i]!.id + "-" + resolvedTheme);
            }}
            onClick={() => setIndex(i)}
          >
            <span aria-hidden="true">{icon}</span>
            {label}
          </button>
        ))}
      </div>
      <Select
        className={styles.mobile}
        label="Guide topic"
        value={String(index)}
        options={topics.map(({ label }, i) => ({ label, value: String(i) }))}
        onChange={(value) => setIndex(Number(value))}
      />
      <div id={id} role="tabpanel" aria-labelledby={id + index} className={styles.panel}>
        <Lesson key={clip} topic={topic} clip={clip} />
      </div>
    </Dialog>
  );
}
