import type { Markup, Point } from "../../types/domain";
import {
  arrowShape,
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

const list = (points: readonly Point[]) => points.map(({ x, y }) => `${x},${y}`).join(" ");

function Arrow({ shape, color, width }: { shape: ArrowShape; color: string; width: number }) {
  const [from, to] = shape.shaft;
  return (
    <>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={color} strokeWidth={width} />
      <polygon points={list(shape.head)} fill={color} />
    </>
  );
}

/** One markup in page points; the overlay scales the whole group with the zoom. */
export function MarkupShape({ markup, hideText = false }: { markup: Markup; hideText?: boolean }) {
  const { type, points, color, size } = markup;
  const stroke = markupStrokeWidth(markup);
  if (type === "arrow")
    return <Arrow shape={arrowShape(points[0]!, points[1]!, size)} color={color} width={stroke} />;
  const box = markupBox(markup, measureMarkupText);
  if (type === "highlight")
    return (
      <rect {...box} className={styles.highlight} fill={color} fillOpacity={HIGHLIGHT_OPACITY} />
    );
  const leader = type === "callout" ? calloutLeader(markup, box) : null;
  const origin = markupTextOrigin(markup, box);
  return (
    <>
      {leader && <Arrow shape={leader} color={color} width={stroke} />}
      {type !== "text" && (
        <rect
          {...box}
          rx={size * 0.25}
          fill={type === "callout" ? "#ffffff" : "none"}
          fillOpacity={0.94}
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
