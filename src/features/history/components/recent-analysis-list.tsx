import { Clock3, FolderOpen, History, MoreVertical, Search, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import type { KeyboardEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n/i18n-provider"

export type RecentAnalysisListItem = {
  videoId: string
  analysisRunId?: string
  contentKey?: string
  partId?: string | null
  platform?: "youtube" | "bilibili"
  title: string
  channelTitle: string | null
  status: string | null
  updatedAt: string
}

export function handleHistoryCardKeyDown(
  event: Pick<KeyboardEvent<HTMLElement>, "key" | "target" | "currentTarget" | "preventDefault">,
  activate: () => void,
): boolean {
  if (event.target !== event.currentTarget) return false
  if (event.key !== "Enter" && event.key !== " ") return false
  event.preventDefault()
  activate()
  return true
}

type RecentAnalysisListProps = {
  items: RecentAnalysisListItem[]
  isLoading: boolean
  activeVideoId: string | null
  activeAnalysisRunId?: string | null
  onSelect: (videoId: string, contentKey?: string, analysisRunId?: string) => void | Promise<void>
  onDeleteAnalysis?: (item: RecentAnalysisListItem) => void | Promise<void>
  onDeleteVideo?: (item: RecentAnalysisListItem) => void | Promise<void>
  onOpenFullHistory?: () => void
  searchable?: boolean
  searchPlaceholder?: string
  emptyMatchMessage?: string
  loadError?: string | null
  onRetry?: () => void
  scrollHeightClassName?: string | null
  showDescription?: boolean
}

export function RecentAnalysisList({
  items,
  isLoading,
  activeVideoId,
  activeAnalysisRunId = null,
  onSelect,
  onDeleteAnalysis,
  onDeleteVideo,
  onOpenFullHistory,
  searchable = true,
  searchPlaceholder,
  emptyMatchMessage,
  loadError = null,
  onRetry,
  scrollHeightClassName = null,
  showDescription = true,
}: RecentAnalysisListProps) {
  const { t, locale } = useI18n()
  const resolvedSearchPlaceholder = searchPlaceholder ?? t("history.search")
  const resolvedEmptyMatchMessage = emptyMatchMessage ?? t("history.noMatch")
  const [query, setQuery] = useState("")
  const normalizedQuery = query.trim().toLowerCase()
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return items
    return items.filter((item) => {
      const haystack = [
        item.title,
        item.channelTitle ?? "",
        item.videoId,
        item.contentKey ?? "",
        item.status ?? ""
      ]
        .join(" ")
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [items, normalizedQuery])

  const listBody = (
    <div className="divide-y divide-border/70 rounded-lg border border-border bg-card">
      {filteredItems.map((item) => {
        const isActive = item.analysisRunId
          ? item.analysisRunId === activeAnalysisRunId
          : item.videoId === activeVideoId

        return (
          <div
            key={item.analysisRunId ?? item.contentKey ?? item.videoId}
            onClick={() => onSelect(item.videoId, item.contentKey, item.analysisRunId)}
            onKeyDown={(event) => handleHistoryCardKeyDown(
              event,
              () => void onSelect(item.videoId, item.contentKey, item.analysisRunId),
            )}
            role="button"
            tabIndex={0}
            className={cn(
              "w-full min-w-0 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              isActive
                ? "bg-accent"
                : "hover:bg-accent/50",
            )}
          >
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
                  {item.title}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {item.channelTitle ?? t("history.unknownChannel")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Badge variant="secondary" className="text-[11px]">
                  {item.status
                    ? translateHistoryStatus(item.status, t)
                    : t("history.saved")}
                </Badge>
                {(item.analysisRunId && onDeleteAnalysis) || (item.contentKey && onDeleteVideo) ? (
                  <details className="relative" onClick={(event) => event.stopPropagation()}>
                    <summary
                      className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={t("common.open")}
                    >
                      <MoreVertical className="h-3.5 w-3.5" aria-hidden />
                    </summary>
                    <div className="absolute right-0 z-20 mt-1 min-w-44 rounded-lg border border-border bg-popover p-1 shadow-lg">
                      {item.analysisRunId && onDeleteAnalysis ? (
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-destructive hover:bg-destructive/10"
                          onClick={() => void onDeleteAnalysis(item)}
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          {t("history.deleteAnalysis")}
                        </button>
                      ) : null}
                      {item.contentKey && onDeleteVideo ? (
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-destructive hover:bg-destructive/10"
                          onClick={() => void onDeleteVideo(item)}
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          {t("history.deleteVideo")}
                        </button>
                      ) : null}
                    </div>
                  </details>
                ) : null}
              </div>
            </div>
            <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="flex min-w-0 items-center gap-1 truncate">
                <Clock3 className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{new Date(item.updatedAt).toLocaleString(locale)}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 font-medium text-foreground">
                <FolderOpen className="h-3 w-3" aria-hidden />
                {t("history.open")}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <section className="min-w-0 space-y-2.5">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("history.recent")}
          </h3>
          {showDescription ? (
            <p className="text-xs text-muted-foreground">
              {t("history.description")}
            </p>
          ) : null}
        </div>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {normalizedQuery
            ? t("history.searchCount", { count: filteredItems.length })
            : `${items.length} ${t("history.saved")}`}
        </span>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-xs text-foreground">{loadError}</p>
          {onRetry ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isLoading}
              onClick={onRetry}
            >
              {t("history.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {searchable && items.length > 0 ? (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={resolvedSearchPlaceholder}
            aria-label={t("history.search")}
            className="h-8 pl-8 text-xs"
          />
        </div>
      ) : null}

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full rounded-md" />
          <Skeleton className="h-14 w-full rounded-md" />
          <Skeleton className="h-14 w-[90%] rounded-md" />
        </div>
      ) : items.length === 0 && loadError ? null : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground">
          {t("history.empty")}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground">
          {resolvedEmptyMatchMessage}
        </div>
      ) : scrollHeightClassName ? (
        <ScrollArea className={scrollHeightClassName}>{listBody}</ScrollArea>
      ) : (
        listBody
      )}

      {onOpenFullHistory ? (
        <div className="flex items-center justify-start pt-0.5">
          <Button
            variant="outline"
            size="xs"
            onClick={onOpenFullHistory}
            className="gap-1.5"
            aria-label={t("history.openFull")}
          >
            <History className="h-3.5 w-3.5" aria-hidden />
            {t("history.openFull")}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function translateHistoryStatus(
  status: string,
  t: ReturnType<typeof useI18n>["t"],
) {
  const statusKeys: Record<string, Parameters<typeof t>[0]> = {
    completed: "history.status.completed",
    error: "history.status.error",
    cancelled: "history.status.cancelled",
  }
  return statusKeys[status] ? t(statusKeys[status]) : status
}
