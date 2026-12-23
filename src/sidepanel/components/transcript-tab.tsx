import { Download, FileText, Loader2, Play, RefreshCw, Search, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/features/common/components/empty-state"
import type { TranscriptSegment, VideoMetadataErrorCode } from "@/features/platform/types"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { cn } from "@/lib/utils"

function matchingIndices(segments: TranscriptSegment[], query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (!normalizedQuery) return null
  const indices: number[] = []
  segments.forEach((segment, index) => {
    if (segment.text.toLocaleLowerCase().includes(normalizedQuery)) indices.push(index)
  })
  return indices
}

export function filterTranscriptSegments(segments: TranscriptSegment[], query: string) {
  return matchingIndices(segments, query)?.map(index => segments[index]) ?? segments
}

export function splitTranscriptHighlight(text: string, query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  if (!normalizedQuery) return [{ text, isMatch: false }]

  const normalizedText = text.toLocaleLowerCase()
  const normalizedStartOffsets: number[] = []
  const normalizedEndOffsets: number[] = []
  let originalOffset = 0

  for (const character of text) {
    const normalizedCharacter = character.toLocaleLowerCase()
    for (let index = 0; index < normalizedCharacter.length; index += 1) {
      normalizedStartOffsets.push(originalOffset)
      normalizedEndOffsets.push(originalOffset + character.length)
    }
    originalOffset += character.length
  }

  const parts: Array<{ text: string; isMatch: boolean }> = []
  let normalizedCursor = 0
  let originalCursor = 0

  while (normalizedCursor < normalizedText.length) {
    const matchIndex = normalizedText.indexOf(normalizedQuery, normalizedCursor)
    if (matchIndex < 0) break

    const originalStart = normalizedStartOffsets[matchIndex]
    const originalEnd = normalizedEndOffsets[matchIndex + normalizedQuery.length - 1]
    if (originalStart > originalCursor) {
      parts.push({ text: text.slice(originalCursor, originalStart), isMatch: false })
    }
    parts.push({ text: text.slice(originalStart, originalEnd), isMatch: true })
    originalCursor = originalEnd
    normalizedCursor = matchIndex + normalizedQuery.length
  }

  if (originalCursor < text.length) {
    parts.push({ text: text.slice(originalCursor), isMatch: false })
  }

  return parts.length > 0 ? parts : [{ text, isMatch: false }]
}

export function HighlightedTranscriptText({
  text,
  query,
}: {
  text: string
  query: string
}) {
  if (text.length > 32768) return <span>{text}</span>
  return (
    <>
      {splitTranscriptHighlight(text, query).map((part, index) =>
        part.isMatch ? (
          <mark key={`${part.text}-${index}`} className="rounded-sm bg-warning/25 px-0.5 text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={`${part.text}-${index}`}>{part.text}</span>
        ),
      )}
    </>
  )
}

type TranscriptTabProps = {
  segments: TranscriptSegment[]
  isLoading: boolean
  errorMessage: string | null
  canLoad: boolean
  isSupportedVideo?: boolean
  metadataErrorCode?: VideoMetadataErrorCode | null
  onRefreshContext?: () => void | Promise<void>
  rawVtt: string | null
  onLoad: () => void | Promise<void>
  onCancelLoad: () => void
  onDownload: () => void | Promise<void>
  onJump: (timestampSeconds: number, index?: number) => void | Promise<void>
  formatTimestamp: (timestampSeconds: number) => string
  /** Segment a Search hit asked to reveal; scrolled into view once. */
  focusTimestamp?: number | null
  /** Original cue index. Pass a fresh object to repeat a request for the same row. */
  documentFocus?: { index: number } | null
  standalone?: boolean
}

export function TranscriptTab({
  segments,
  isLoading,
  errorMessage,
  canLoad,
  isSupportedVideo = true,
  metadataErrorCode = null,
  onRefreshContext,
  rawVtt,
  onLoad,
  onCancelLoad,
  onDownload,
  onJump,
  formatTimestamp,
  focusTimestamp: requestedTimestamp = null,
  documentFocus = null,
  standalone = false,
}: TranscriptTabProps) {
  const { t } = useI18n()
  const focusTimestamp = standalone || documentFocus ? null : requestedTimestamp
  const [query, setQuery] = useState("")
  const [pageOffset, setOffset] = useState(0)
  const pageSize = 100
  const listRef = useRef<HTMLDivElement | null>(null)
  const documentRow = useRef<HTMLButtonElement | null>(null)
  const matches = useMemo(() => matchingIndices(segments, query), [query, segments])
  const count = matches?.length ?? segments.length
  const offset = pageOffset < count ? pageOffset : 0
  const pageEnd = Math.min(count, offset + pageSize)
  const request = documentFocus && segments[documentFocus.index] ? documentFocus : null
  const [lastRequest, setLastRequest] = useState<typeof request>(null)

  // Reveal once before committing the row ref. Later searches and page changes stay manual.
  if (request !== lastRequest) {
    setLastRequest(request)
    if (request) {
      const position = matches ? matches.indexOf(request.index) : request.index
      if (position < 0) setQuery("")
      const target = position < 0 ? request.index : position
      setOffset(Math.floor(target / pageSize) * pageSize)
    }
  }

  useEffect(() => {
    if (!request) return
    documentRow.current?.focus({ preventScroll: true })
    documentRow.current?.scrollIntoView({ block: "center" })
  }, [request])

  useEffect(() => {
    if (focusTimestamp === null) return

    const index = matches
      ? matches.findIndex(i => segments[i].startSec === focusTimestamp)
      : segments.findIndex(segment => segment.startSec === focusTimestamp)
    if (index >= 0) setOffset(Math.floor(index / pageSize) * pageSize)
  }, [focusTimestamp])

  useEffect(() => {
    if (focusTimestamp === null) return
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-segment-start="${focusTimestamp}"]`,
    )

    node?.scrollIntoView({ block: "center" })
  }, [focusTimestamp, offset])

  if (!standalone && !canLoad && segments.length === 0) {
    const titleKey = !isSupportedVideo
      ? "video.unsupported"
      : metadataErrorCode === "bilibili_login_required"
        ? "video.metadataLoginRequired"
        : metadataErrorCode === "bilibili_access_denied"
          ? "video.metadataAccessDenied"
          : metadataErrorCode === "bilibili_rate_limited"
            ? "video.metadataRateLimited"
            : metadataErrorCode === "bilibili_retry_cooldown_active"
              ? "video.metadataCooldownActive"
            : metadataErrorCode === "bilibili_session_restricted"
              ? "video.metadataRestricted"
        : metadataErrorCode === "current_part_cid_missing"
          ? "video.metadataIncomplete"
          : metadataErrorCode
            ? "video.metadataUnavailable"
            : "video.metadataNotReady"
    return (
      <div className="min-w-0" data-layout-check="transcript-tab">
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<FileText />}
          title={t(titleKey)}
          description={isSupportedVideo
            ? t(metadataErrorCode === "bilibili_retry_cooldown_active"
              ? "video.metadataCooldownDescription"
              : "video.metadataRefreshDescription")
            : t("transcript.loadDescription")}
          action={isSupportedVideo && onRefreshContext ? (
            <Button type="button" size="sm" onClick={onRefreshContext}>
              {t("video.refreshContext")}
            </Button>
          ) : undefined}
        />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-layout-check="transcript-tab">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{t("side.transcript")}</h2>
          {!standalone && segments.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("transcript.description")}</p>
          ) : null}
        </div>
        {!standalone && <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={!rawVtt}
            title={rawVtt ? t("transcript.downloadOriginal") : t("transcript.unavailable")}
            onClick={onDownload}
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            {t("transcript.download")}
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={!canLoad && !isLoading}
            onClick={isLoading ? onCancelLoad : onLoad}
            className="gap-1.5"
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            {isLoading ? t("common.cancel") : segments.length > 0 ? t("transcript.reload") : t("transcript.load")}
          </Button>
        </div>}
      </div>

      {segments.length > 0 ? (
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <label className="sr-only" htmlFor="transcript-search-input">
              {t("transcript.search")}
            </label>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="transcript-search-input"
              type="search"
              value={query}
              onChange={(event) => {setQuery(event.target.value);setOffset(0)}}
              placeholder={t("transcript.search")}
              className="h-8 min-w-0 pl-8 pr-8 text-xs [&::-webkit-search-cancel-button]:hidden"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={t("common.clear")}
                onClick={() => {setQuery("");setOffset(0)}}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
          {query.trim().length > 0 ? (
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {t("transcript.resultCount", { count })}
            </span>
          ) : null}
        </div>
      ) : null}

      {errorMessage ? (
        <p role="alert" className="max-w-full rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive [overflow-wrap:anywhere]">
          {errorMessage}
        </p>
      ) : null}

      {isLoading && segments.length === 0 ? (
        <div role="status" aria-label={t("transcript.loading")} className="space-y-2">
          <Skeleton className="h-12 w-full rounded-md" />
          <Skeleton className="h-12 w-full rounded-md" />
          <Skeleton className="h-12 w-[92%] rounded-md" />
        </div>
      ) : standalone && segments.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("transcript.notLoaded")}</p>
      ) : segments.length === 0 ? (
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<FileText />}
          title={t("transcript.notLoaded")}
          description={t("transcript.loadDescription")}
          action={(
            <Button type="button" size="sm" disabled={!canLoad || isLoading} onClick={onLoad}>
              {t("transcript.load")}
            </Button>
          )}
        />
      ) : count === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground">
          {t("transcript.noMatch", { query })}
        </div>
      ) : (
        <div ref={listRef} className="divide-y divide-border/60 rounded-lg border border-border bg-card">
          {count > pageSize && <div className="flex justify-between p-2 text-xs">
            <button disabled={!offset} onClick={() => setOffset(offset - pageSize)}>←</button>
            {offset + 1}–{pageEnd} / {count}
            <button disabled={pageEnd >= count} onClick={() => setOffset(pageEnd)}>→</button>
          </div>}
          {Array.from({ length: pageEnd - offset }, (_, row) => {
            const index = matches ? matches[offset + row] : offset + row
            const segment = segments[index]
            const isFocused = documentFocus
              ? documentFocus.index === index
              : focusTimestamp === segment.startSec
            return (
              <button
                key={index}
                ref={documentFocus && isFocused ? documentRow : undefined}
                type="button"
                data-segment-start={segment.startSec}
                aria-current={isFocused ? "true" : undefined}
                onClick={() => standalone ? onJump(segment.startSec, index) : onJump(segment.startSec)}
                aria-label={t("transcript.jump", { timestamp: formatTimestamp(segment.startSec) })}
                className={cn(
                  "scroll-mt-24 flex w-full min-w-0 items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  isFocused ? "border-l-2 border-foreground bg-accent/80" : "",
                )}
              >
                <span className="flex w-12 shrink-0 items-center gap-1 pt-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                  {!standalone && <Play className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  {formatTimestamp(segment.startSec)}
                </span>
                <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
                  <HighlightedTranscriptText text={segment.text} query={query} />
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
