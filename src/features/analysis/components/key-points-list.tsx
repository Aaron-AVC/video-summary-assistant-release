import { Play } from "lucide-react"

import type { AnalysisKeyPoint } from "@/features/analysis/lib/analysis-schema"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useI18n } from "@/lib/i18n/i18n-provider"

type KeyPointsListProps = {
  keyPoints: AnalysisKeyPoint[]
  isLoading: boolean
  onJump: (timestampSeconds: number) => void | Promise<void>
  formatTimestamp: (timestampSeconds: number) => string
}

function hasJumpRange(point: AnalysisKeyPoint): point is AnalysisKeyPoint & {
  startSec: number
  endSec: number
} {
  return "startSec" in point && "endSec" in point
}

export function KeyPointsList({
  keyPoints,
  isLoading,
  onJump,
  formatTimestamp
}: KeyPointsListProps) {
  const { t } = useI18n()
  return (
    <section className="min-w-0 space-y-2 border-t border-border pt-3.5">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("overview.keyPoints")}
        </h3>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {t("overview.itemCount", { count: keyPoints.length })}
        </span>
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-[88%] rounded-md" />
        </div>
      ) : (
        <ul className="divide-y divide-border/60">
          {keyPoints.map((point, index) => (
            <li
              key={`kp-${index}`}
              className="flex min-w-0 items-start gap-2.5 py-2.5 first:pt-1 last:pb-0"
            >
              <span className="mt-1 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="max-w-full text-[13.5px] leading-6 text-foreground/95 [overflow-wrap:anywhere]">
                  {point.text}
                </span>
                {hasJumpRange(point) ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatTimestamp(point.startSec)} – {formatTimestamp(point.endSec)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="h-6 gap-1 px-2 text-[11px] text-foreground hover:bg-accent"
                      onClick={() => onJump(point.startSec)}
                    >
                      <Play className="h-3 w-3" aria-hidden />
                      {t("overview.jump")}
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          ))}
          {keyPoints.length === 0 ? (
            <li className="py-2 text-xs text-muted-foreground">
              {t("overview.runPoints")}
            </li>
          ) : null}
        </ul>
      )}
    </section>
  )
}
