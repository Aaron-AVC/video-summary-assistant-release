import { LocalRecords } from "@/features/history/components/local-records"
import { useEffect, useRef } from "react"
import { Bookmark, History, Loader2, MessageSquare, Play, Search, Video, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/features/common/components/empty-state"
import {
  RecentAnalysisList,
  type RecentAnalysisListItem,
} from "@/features/history/components/recent-analysis-list"
import type { SearchResult, SearchResultKind } from "@/sidepanel/search/search-controller"
import { createSearchImeSubmitGuard } from "@/sidepanel/search/search-ime-guard"
import { useI18n } from "@/lib/i18n/i18n-provider"

const KIND_LABEL_KEYS: Record<SearchResultKind, string> = {
  "current-runtime-content": "search.kind.current",
  "historical-analysis": "search.kind.historical",
  "knowledge": "search.kind.knowledge",
  "qa-thread": "search.kind.ask",
}

function KindIcon({ kind }: { kind: SearchResultKind }) {
  switch (kind) {
    case "current-runtime-content":
      return <Video className="h-3 w-3 shrink-0" aria-hidden="true" />
    case "historical-analysis":
      return <History className="h-3 w-3 shrink-0" aria-hidden="true" />
    case "knowledge":
      return <Bookmark className="h-3 w-3 shrink-0" aria-hidden="true" />
    case "qa-thread":
      return <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
  }
}

type SearchTabProps = {
  query: string
  onQueryChange: (query: string) => void
  onSubmit: () => void | Promise<void>
  onClear?: () => void
  onCompositionChange?: (composing: boolean) => void
  results: SearchResult[]
  isSearching: boolean
  isPending?: boolean
  isComposing?: boolean
  errorMessage: string | null
  onOpen: (result: SearchResult) => void | Promise<void>
  formatTimestamp: (timestampSeconds: number) => string
  recentItems?: RecentAnalysisListItem[]
  isHistoryLoading?: boolean
  historyLoadError?: string | null
  onRetryHistory?: () => void
  activeVideoId?: string | null
  activeAnalysisRunId?: string | null
  onSelectHistory?: (videoId: string | null, contentKey?: string, analysisRunId?: string, localSourceId?: string) => void | Promise<void>
  onDeleteAnalysis?: (item: RecentAnalysisListItem) => void | Promise<void>
  onDeleteVideo?: (item: RecentAnalysisListItem) => void | Promise<void>
  onOpenFullHistory?: () => void
}

export function SearchTab({
  query,
  onQueryChange,
  onSubmit,
  onClear,
  onCompositionChange,
  results,
  isSearching,
  isPending = false,
  isComposing = false,
  errorMessage,
  onOpen,
  formatTimestamp,
  recentItems,
  isHistoryLoading = false,
  historyLoadError = null,
  onRetryHistory,
  activeVideoId = null,
  activeAnalysisRunId = null,
  onSelectHistory,
  onDeleteAnalysis,
  onDeleteVideo,
  onOpenFullHistory,
}: SearchTabProps) {
  const { t } = useI18n()
  const trimmedQuery = query.trim()
  const imeGuardRef = useRef<ReturnType<typeof createSearchImeSubmitGuard> | null>(null)
  if (!imeGuardRef.current) {
    imeGuardRef.current = createSearchImeSubmitGuard()
  }
  const imeGuard = imeGuardRef.current
  const prevComposingPropRef = useRef(isComposing)

  useEffect(() => {
    if (prevComposingPropRef.current && !isComposing) {
      imeGuard.onCompositionReset()
    }
    prevComposingPropRef.current = isComposing
  }, [imeGuard, isComposing])

  const hasActiveQuery = trimmedQuery.length > 0
  const searchState = !hasActiveQuery
    ? "idle"
    : errorMessage && !isSearching && !isPending && !isComposing
      ? "error"
      : isComposing
        ? "composing"
        : isPending && !isSearching
          ? "pending"
          : isSearching && results.length === 0
            ? "searching"
            : results.length > 0
              ? "results"
              : "empty"

  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-layout-check="search-tab">
      <div className="min-w-0 space-y-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{t("side.records")}</h2>
          <p className="text-xs text-muted-foreground">{t("search.idleHint")}</p>
        </div>
        <form
          className="flex min-w-0 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (imeGuard.shouldSuppressSubmit() || isComposing) {
              return
            }
            void onSubmit()
          }}
        >
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">{t("search.placeholder")}</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={query}
              onKeyDown={(event) => {
                const nativeEvent = event.nativeEvent as { isComposing?: boolean; keyCode?: number }
                imeGuard.onKeyDown({
                  key: event.key,
                  isComposing: nativeEvent.isComposing,
                  keyCode: nativeEvent.keyCode,
                })
              }}
              onKeyUp={(event) => {
                const nativeEvent = event.nativeEvent as { isComposing?: boolean; keyCode?: number }
                imeGuard.onKeyUp({
                  key: event.key,
                  isComposing: nativeEvent.isComposing,
                  keyCode: nativeEvent.keyCode,
                })
              }}
              onCompositionStart={() => {
                imeGuard.onCompositionStart()
                onCompositionChange?.(true)
              }}
              onCompositionEnd={(event) => {
                imeGuard.onCompositionEnd()
                onCompositionChange?.(false)
                onQueryChange(event.currentTarget.value)
              }}
              onChange={(event) => {
                imeGuard.onChange()
                onQueryChange(event.target.value)
              }}
              placeholder={t("search.placeholder")}
              className="h-8 min-w-0 pl-8 pr-8 text-xs [&::-webkit-search-cancel-button]:hidden"
            />
            {query.length > 0 || isComposing || isPending ? (
              <button
                type="button"
                aria-label={t("search.clearAria")}
                onClick={() => {
                  imeGuard.onClear()
                  if (onClear) onClear()
                  else onQueryChange("")
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null}
          </label>
          <Button
            type="submit"
            size="xs"
            className="shrink-0 gap-1"
            onClick={() => imeGuard.onSubmitButtonClick()}
            disabled={!hasActiveQuery || isSearching || isComposing}
          >
            {isSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {t("search.submit")}
          </Button>
        </form>
      </div>

      {searchState === "error" && errorMessage ? (
        <div
          role="alert"
          data-search-state="error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{errorMessage}</p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="shrink-0"
            onClick={() => void onSubmit()}
          >
            {t("search.retry")}
          </Button>
        </div>
      ) : null}

      {searchState === "idle" ? (
        recentItems !== undefined && onSelectHistory ? (
          <div data-search-state="idle">
            <LocalRecords open={onSelectHistory} />
            <RecentAnalysisList
              items={recentItems}
              isLoading={isHistoryLoading}
              activeVideoId={activeVideoId}
              activeAnalysisRunId={activeAnalysisRunId}
              onSelect={onSelectHistory}
              onDeleteAnalysis={onDeleteAnalysis}
              onDeleteVideo={onDeleteVideo}
              loadError={historyLoadError}
              onRetry={onRetryHistory}
              onOpenFullHistory={onOpenFullHistory}
              searchable={false}
              showDescription={false}
              scrollHeightClassName={null}
            />
          </div>
        ) : (
          <EmptyState
            data-search-state="idle"
            className="rounded-lg border border-dashed border-border bg-card p-6"
            icon={<Search />}
            title={t("search.idle")}
            description={t("search.description")}
          />
        )
      ) : searchState === "composing" ? (
        <div
          role="status"
          data-search-state="composing"
          className="rounded-lg border border-dashed border-border bg-card px-3 py-3 text-xs text-muted-foreground"
        >
          {t("search.composing")}
        </div>
      ) : searchState === "pending" ? (
        <div
          role="status"
          data-search-state="pending"
          className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-card px-3 py-3 text-xs text-muted-foreground"
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
          <span>{t("search.pending")}</span>
        </div>
      ) : searchState === "searching" ? (
        <div role="status" data-search-state="searching" aria-label={t("search.loading")} className="space-y-2">
          <Skeleton className="h-14 w-full rounded-md" />
          <Skeleton className="h-14 w-full rounded-md" />
          <Skeleton className="h-14 w-[92%] rounded-md" />
        </div>
      ) : searchState === "empty" ? (
        <div
          data-search-state="empty"
          className="rounded-lg border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground"
        >
          {t("search.noResults", { query: trimmedQuery })}
        </div>
      ) : searchState === "results" ? (
        <div className="space-y-2" data-search-state="results">
          <div className="text-xs font-medium text-muted-foreground">
            {t("search.resultsCount", { count: results.length })}
          </div>
          <div className="divide-y divide-border/70 rounded-lg border border-border bg-card">
            {results.map((result) => (
              <button
                key={result.id}
                type="button"
                onClick={() => void onOpen(result)}
                data-search-kind={result.kind}
                aria-label={t("search.open", { title: result.title })}
                className="flex w-full min-w-0 flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <div className="flex w-full min-w-0 items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground whitespace-nowrap">
                      <KindIcon kind={result.kind} />
                      {t(KIND_LABEL_KEYS[result.kind] as never)}
                    </span>
                    <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-foreground line-clamp-2 [overflow-wrap:anywhere]">
                      {result.title}
                    </span>
                  </div>
                  {result.timestampSeconds !== null ? (
                    <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                      <Play className="h-3 w-3" aria-hidden="true" />
                      {formatTimestamp(result.timestampSeconds)}
                    </span>
                  ) : null}
                </div>
                {result.snippet ? (
                  <p className="w-full min-w-0 text-xs leading-relaxed text-muted-foreground line-clamp-3 [overflow-wrap:anywhere]">
                    {result.snippet}
                  </p>
                ) : null}
                {result.subtitle ? (
                  <span className="w-full min-w-0 truncate text-[11px] text-muted-foreground/85">
                    {result.subtitle}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
