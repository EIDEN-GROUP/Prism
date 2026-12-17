import { FACETS, MARK_VIEWBOX } from "./geometry";

/** Order and hinge of each facet, as if one strip of paper were folded from the tail round to the bowl. */
const motion: Record<string, { i: number; fill: string; origin?: string; fold?: string }> = {
  tail: { i: 0, fill: "#0a63ba", origin: "50% 0", fold: "unfold-y" },
  "tail-fold": { i: 2, fill: "#00326a", fold: "unfold-shade" },
  left: { i: 1, fill: "#0b6ccb", origin: "50% 100%", fold: "unfold-y" },
  "left-fold": { i: 3, fill: "#00326a", fold: "unfold-shade" },
  top: { i: 2, fill: "#0a62b8", origin: "0 50%", fold: "unfold-x" },
  "top-fold": { i: 4, fill: "#00326a", fold: "unfold-shade" },
  right: { i: 3, fill: "#0b6ccb", origin: "50% 0", fold: "unfold-y" },
  bottom: { i: 4, fill: "#0a62b8", origin: "100% 50%", fold: "unfold-x" },
  "bottom-fold": { i: 5, fill: "#00326a", fold: "unfold-shade" },
  arrow: { i: 6, fill: "#ddf3a3", fold: "unfold-arrow" },
};

/** The mark as large artwork: lighter azures so it reads on an azure ground. Decorative only. */
export function FoldArt({ className }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={className} aria-hidden>
      <g className="fold">
        {FACETS.map((f) => {
          const m = motion[f.id]!;
          return <polygon key={f.id} points={f.points} fill={m.fill} style={{ "--i": m.i, "--fold": m.fold, transformOrigin: m.origin } as React.CSSProperties} />;
        })}
      </g>
    </svg>
  );
}
