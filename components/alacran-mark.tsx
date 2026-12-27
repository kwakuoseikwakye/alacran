import { MARK_BEADS, MARK_BOX, MARK_CLAWS, MARK_FANG } from "@/components/alacran-mark-shapes"
import { cn } from "@/lib/utils"

/**
 * The Alacrán mark: a scorpion in profile, its tail a curl of beads.
 *
 * Real vector, drawn from the shapes `scripts/generate-logo.py` writes, so it
 * is sharp at any size and takes the brand colour from the token. The same
 * script writes the website's `landing/logo.png` and the app icon; change the
 * artwork there and rerun, never here.
 *
 * Square, so any size utility works. It is decoration wherever it appears (the
 * name "Alacrán" is always beside it), hence `aria-hidden`.
 */
export function AlacranMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${MARK_BOX} ${MARK_BOX}`}
      aria-hidden="true"
      focusable="false"
      fill="var(--brand)"
      className={cn("alacran-mark aspect-square h-auto w-6 shrink-0 select-none", className)}
    >
      {MARK_CLAWS.map((d) => (
        <path key={d} d={d} />
      ))}
      {MARK_BEADS.map(([cx, cy, r]) => (
        <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={r} />
      ))}
      <path d={MARK_FANG} />
    </svg>
  )
}
