import { cn } from "@/lib/utils";
import { BAND_DESCRIPTIONS, BAND_LABELS, BAND_STYLE, formatListScore, type Band } from "./bands";

/** "74 · Strong match": the score as a whole number with its band, as L-18 asks. */
export function ScoreBand({
  score,
  band,
  className,
}: {
  score: number;
  band: Band;
  className?: string;
}) {
  return (
    <span
      title={BAND_DESCRIPTIONS[band]}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium whitespace-nowrap",
        BAND_STYLE[band],
        className
      )}
    >
      <span className="font-mono tabular-nums">{formatListScore(score)}</span>
      <span aria-hidden="true">·</span>
      <span>{BAND_LABELS[band]}</span>
    </span>
  );
}
