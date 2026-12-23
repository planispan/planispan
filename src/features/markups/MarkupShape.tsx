import type { Markup, Point } from "../../types/domain";
import {
  arrowParts,
  calloutLeader,
  HIGHLIGHT_OPACITY,
  MARKUP_LINE_HEIGHT,
  markupBox,
  markupLines,
  markupStrokeWidth,
  markupTextOrigin,
  type ArrowShape,
} from "../../utils/markups";
import { markupFontFamily, measureMarkupText } from "./markupHit";
import styles from "./MarkupOverlay.module.css";

/** As in the annotated PDF. */
const FRAME_OPACITY = 0.94;

const list = (points: readonly Point[]) => points.map(({ x, y }) => `${x},${y}`).join(" ");

function Arrow({
  shaft: [from, to],
  heads,
  color,
  width,
}: {
  shaft: ArrowShape["shaft"];
  heads: readonly ArrowShape["head"][];
  color: string;
  width: number;
}) {
  return (
    <>
      <line
        x1={from.x}
        y1={from.y}
        x2={to.x}
        y2={to.y}
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
      />
      {heads.map((head, index) => (
        <polygon key={index} points={list(head)} fill={color} />
      ))}
    </>
  );
}

/** One markup in page points; the overlay scales the whole group with the zoom. */
export function MarkupShape({ markup, hideText = false }: { markup: Markup; hideText?: boolean }) {
  const { type, color, size } = markup;
  const stroke = markupStrokeWidth(markup);
  if (type === "arrow") return <Arrow {...arrowParts(markup)} color={color} width={stroke} />;
  const box = markupBox(markup, measureMarkupText);
  if (type === "highlight")
    return (
      <rect {...box} className={styles.highlight} fill={color} fillOpacity={HIGHLIGHT_OPACITY} />
    );
  const leader = type === "callout" ? calloutLeader(markup, box) : null;
  const origin = markupTextOrigin(markup, box);
  return (
    <>
      {leader && <Arrow shaft={leader.shaft} heads={[leader.head]} color={color} width={stroke} />}
      {markup.background && (
        <rect {...box} rx={size * 0.25} fill="#ffffff" fillOpacity={FRAME_OPACITY} />
      )}
      {type !== "text" && (
        <rect
          {...box}
          rx={size * 0.25}
          fill={type === "callout" ? "#ffffff" : "none"}
          fillOpacity={FRAME_OPACITY}
          stroke={color}
          strokeWidth={stroke}
        />
      )}
      {!hideText && (
        <text
          fill={color}
          fontFamily={markupFontFamily}
          fontSize={size}
          fontWeight={type === "stamp" ? 700 : 400}
        >
          {markupLines(markup).map((line, index) => (
            <tspan
              key={index}
              x={origin.x}
              y={origin.y + index * size * MARKUP_LINE_HEIGHT}
              xmlSpace="preserve"
            >
              {line}
            </tspan>
          ))}
        </text>
      )}
    </>
  );
}
