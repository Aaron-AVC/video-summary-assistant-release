import { Play } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useI18n } from "@/lib/i18n/i18n-provider"

export type SegmentTimelineItem = {
  id: string
  title: string
  summary: string
  detail: string
  startSec: number
  endSec: number
}

type SegmentTimelineProps = {
  segments: SegmentTimelineItem[]
  isLoading: boolean
  onJump: (timestampSeconds: number) => void | Promise<void>
  formatTimestamp: (timestampSeconds: number) => string
}

export function SegmentTimeline({
  segments,
  isLoading,
  onJump,
  formatTimestamp
}: SegmentTimelineProps) {
  const { t } = useI18n()
  return (
    <section
      className="min-w-0 space-y-2 border-t border-border pt-3.5"
      data-layout-check="chapters-panel"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("overview.chapters")}
        </h3>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {t("overview.itemCount", { count: segments.length })}
        </span>
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-16 w-full rounded-md" />
          <Skeleton className="h-16 w-full rounded-md" />
          <Skeleton className="h-16 w-[92%] rounded-md" />
        </div>
      ) : segments.length > 0 ? (
        <div className="divide-y divide-border/70">
          {segments.map((segment) => (
            <article key={segment.id} className="min-w-0 py-3 first:pt-1 last:pb-0">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="inline-block font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                    {formatTimestamp(segment.startSec)} – {formatTimestamp(segment.endSec)}
                  </span>
                  <h4 className="max-w-full text-[13.5px] font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">
                    {segment.title}
                  </h4>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="shrink-0 gap-1"
                  onClick={() => onJump(segment.startSec)}
                >
                  <Play className="h-3 w-3" aria-hidden />
                  {t("overview.jumpHere")}
                </Button>
              </div>
              <p className="mt-1.5 max-w-full text-[13px] leading-5 text-foreground/90 [overflow-wrap:anywhere]">
                {segment.summary}
              </p>
              {segment.detail ? (
                <p className="mt-1 max-w-full text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                  {segment.detail}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("overview.chaptersAfter")}
        </p>
      )}
    </section>
  )
}
