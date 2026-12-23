import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronDown, Download, RefreshCcw, Settings } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  MarkdownExportPanel,
  type MarkdownExportPanelProps,
} from "@/features/export/components/markdown-export-panel"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { cn } from "@/lib/utils"

type CurrentVideoCardProps = {
  documentMode?: { label: string; returnLabel: string; onReturn: () => void }
  platform: "youtube" | "bilibili" | null
  partId: string | null
  title: string
  author: string | null
  canonicalUrl: string
  videoId: string
  timestampLabel: string
  timestampText?: string
  isReady: boolean
  runtimeStatus: string
  providerName: string | null
  providerModel: string | null
  analysisState: string
  analysisTone?: "idle" | "busy" | "ready" | "error"
  onRefresh: () => void | Promise<void>
  markdownExport?: MarkdownExportPanelProps
  onOpenSettings?: () => void
  isSettingsOpen?: boolean
}

export function CurrentVideoCard({
  documentMode,
  platform,
  partId,
  title,
  author,
  canonicalUrl,
  videoId,
  timestampLabel,
  timestampText,
  isReady,
  runtimeStatus,
  providerName,
  providerModel,
  analysisState,
  analysisTone = "idle",
  onRefresh,
  markdownExport,
  onOpenSettings,
  isSettingsOpen = false,
}: CurrentVideoCardProps) {
  const { t } = useI18n()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const exportContainerRef = useRef<HTMLDivElement | null>(null)
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null)
  const exportPopoverRef = useRef<HTMLDivElement | null>(null)

  const closeExportPopover = useCallback((restoreFocus: boolean) => {
    setExportOpen(false)
    if (restoreFocus) {
      requestAnimationFrame(() => {
        exportTriggerRef.current?.focus()
      })
    }
  }, [])

  const localizedRuntimeStatus = runtimeStatus === "idle" ? t("video.runtimeIdle")
    : runtimeStatus === "loading" ? t("video.runtimeLoading")
      : runtimeStatus === "ready" ? t("video.runtimeReady")
        : runtimeStatus === "error" ? t("video.runtimeError")
          : runtimeStatus

  useEffect(() => {
    if (!exportOpen) return
    const focusTimer = requestAnimationFrame(() => {
      const container = exportPopoverRef.current
      if (!container) return
      const firstFocusable = container.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      ;(firstFocusable ?? container).focus()
    })
    const handlePointerDown = (event: PointerEvent) => {
      if (!exportContainerRef.current?.contains(event.target as Node)) {
        closeExportPopover(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        closeExportPopover(true)
      }
    }
    window.addEventListener("pointerdown", handlePointerDown)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      cancelAnimationFrame(focusTimer)
      window.removeEventListener("pointerdown", handlePointerDown)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [closeExportPopover, exportOpen])

  const platformLabel = platform === "bilibili"
    ? `Bilibili${partId ? ` · P${partId}` : ""}`
    : platform === "youtube"
      ? "YouTube"
      : t("video.unsupported")

  const statusDotClass = analysisTone === "ready"
    ? "bg-success"
    : analysisTone === "busy"
      ? "bg-warning animate-pulse"
      : analysisTone === "error"
        ? "bg-destructive"
        : "bg-muted-foreground/50"

  const modelSummary = providerName
    ? (providerModel ? `${providerName} · ${providerModel}` : providerName)
    : (providerModel ?? t("video.notConfigured"))

  return (
    <TooltipProvider delayDuration={250}>
      <header
        className="min-w-0 pb-2"
        data-layout-check="header"
      >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <h1
              className="min-w-0 flex-1 line-clamp-2 text-[13.5px] font-semibold leading-[1.35] text-foreground [overflow-wrap:anywhere]"
              title={title}
            >
              {title}
            </h1>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start">
            <p className="max-w-[18rem] text-xs leading-snug">{title}</p>
          </TooltipContent>
        </Tooltip>

        <div ref={exportContainerRef} className="relative flex shrink-0 items-center gap-0.5 pt-0.5">
          {documentMode ? <Button size="xs" variant="outline" data-testid="video-mode" onClick={documentMode.onReturn}>
            {documentMode.returnLabel}
          </Button> : <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onRefresh}
                aria-label={t("video.refreshContext")}
              >
                <RefreshCcw className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("video.refreshContext")}</TooltipContent>
          </Tooltip>}

          {markdownExport ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    ref={exportTriggerRef}
                    type="button"
                    variant={exportOpen ? "secondary" : "ghost"}
                    size="icon-sm"
                    data-testid="header-export-button"
                    aria-label={t("export.trigger")}
                    aria-expanded={exportOpen}
                    aria-haspopup="dialog"
                    onClick={() => {
                      if (exportOpen) {
                        closeExportPopover(false)
                      } else {
                        setExportOpen(true)
                      }
                    }}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t("export.trigger")}</TooltipContent>
              </Tooltip>
              {exportOpen ? (
                <div
                  ref={exportPopoverRef}
                  tabIndex={-1}
                  role="dialog"
                  aria-label={t("export.title")}
                  className="absolute right-0 top-full z-40 mt-1.5 w-[min(21rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <MarkdownExportPanel {...markdownExport} variant="popover" />
                </div>
              ) : null}
            </>
          ) : null}

          {onOpenSettings ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant={isSettingsOpen ? "secondary" : "ghost"}
                  size="icon-sm"
                  data-testid="header-settings-button"
                  aria-label={t("side.settings")}
                  aria-pressed={isSettingsOpen}
                  aria-expanded={isSettingsOpen}
                  onClick={onOpenSettings}
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("side.settings")}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </div>

      <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Badge
            variant={isReady ? "secondary" : "outline"}
            className="h-5 shrink-0 px-1.5 text-[11px] font-medium text-muted-foreground"
          >
            {documentMode?.label ?? platformLabel}
          </Badge>
          <span
            className="min-w-0 flex-1 truncate text-[11.5px]"
            title={author ?? (documentMode ? "" : t("video.unknownAuthor"))}
          >
            {author ?? (documentMode ? "" : t("video.unknownAuthor"))}
          </span>
        </div>
        <span
          className="shrink-0 font-mono text-[11px] tabular-nums text-foreground/85"
          title={timestampLabel}
        >
          {documentMode ? null : timestampText ?? timestampLabel}
        </span>
      </div>

      <div className="mt-0.5 flex min-w-0 items-center">
        <button
          type="button"
          data-testid="header-details-toggle"
          aria-expanded={detailsOpen}
          aria-label={t("video.details")}
          onClick={() => setDetailsOpen((prev) => !prev)}
          title={`${analysisState}${providerModel ? ` · ${providerModel}` : ""}`}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded py-0.5 text-left text-[11.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusDotClass)} aria-hidden />
          <span className="shrink-0 font-medium text-foreground/85">{analysisState}</span>
          <span aria-hidden className="shrink-0 text-muted-foreground/60">·</span>
          <span className="min-w-0 truncate font-mono text-[11px]">{modelSummary}</span>
          <ChevronDown
            className={cn("h-3 w-3 shrink-0 transition-transform", detailsOpen ? "rotate-180" : "")}
            aria-hidden
          />
        </button>
      </div>

      {detailsOpen ? (
        <div className="mt-2 flex flex-col gap-1.5 rounded-md border border-border bg-secondary/60 px-2.5 py-2 text-[11px]">
          <div className="flex min-w-0 justify-between gap-3">
            <span className="shrink-0 text-muted-foreground">{t("toolbar.title")}</span>
            <span className="min-w-0 truncate text-right font-medium text-foreground">
              {providerName ?? t("video.notConfigured")}
              {providerModel ? ` · ${providerModel}` : ""}
            </span>
          </div>
          {!documentMode && <><div className="flex min-w-0 justify-between gap-3">
            <span className="shrink-0 text-muted-foreground">{t("video.runtime")}</span>
            <span className="min-w-0 text-right font-medium text-foreground">{localizedRuntimeStatus}</span>
          </div>
          <div className="flex min-w-0 justify-between gap-3">
            <span className="shrink-0 text-muted-foreground">{t("video.videoId")}</span>
            <span className="min-w-0 text-right font-mono text-foreground [overflow-wrap:anywhere]">{videoId}</span>
          </div>
          <div className="flex min-w-0 justify-between gap-3">
            <span className="shrink-0 text-muted-foreground">{t("video.url")}</span>
            <span className="min-w-0 break-all text-right text-foreground">{canonicalUrl}</span>
          </div></>}
        </div>
      ) : null}
      </header>
    </TooltipProvider>
  )
}
