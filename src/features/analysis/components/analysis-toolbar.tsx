import { useState } from "react"
import { Info, Loader2, PlayCircle, RotateCcw, Settings2, Square } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  ANALYSIS_PRESET_IDS,
  type AnalysisPresetId,
} from "@/features/analysis/lib/analysis-preset"
import {
  getAnalysisAction,
  type AnalysisPhase,
} from "@/sidepanel/lib/sidepanel-ux"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { cn } from "@/lib/utils"

type AnalysisToolbarProps = {
  hasProvider: boolean
  hasAnalysis: boolean
  canAnalyze: boolean
  status: AnalysisPhase
  lastAnalyzedAt: string | null
  analysisPresetId: AnalysisPresetId
  isAnalysisPresetLoading?: boolean
  isAnalysisPresetSaving?: boolean
  onAnalysisPresetChange: (presetId: AnalysisPresetId) => void | Promise<void>
  onAnalyze: (options?: { force?: boolean }) => void | Promise<void>
  onCancel: () => void
  onConfigureProvider: () => void
}

export function AnalysisToolbar({
  hasProvider,
  hasAnalysis,
  canAnalyze,
  status,
  lastAnalyzedAt,
  analysisPresetId,
  isAnalysisPresetLoading = false,
  isAnalysisPresetSaving = false,
  onAnalysisPresetChange,
  onAnalyze,
  onCancel,
  onConfigureProvider,
}: AnalysisToolbarProps) {
  const { t } = useI18n()
  const [showPresetHint, setShowPresetHint] = useState(false)
  const isAnalyzing = status === "loading-transcript" || status === "analyzing" || status === "cancelling"
  const isFinalizing = status === "finalizing"
  const action = getAnalysisAction({ hasProvider, hasAnalysis, isAnalyzing, isFinalizing })
  const isCancelling = status === "cancelling"
  const statusKey = status === "loading-transcript" ? "runtime.statusLoadingTranscript"
    : status === "analyzing" ? "runtime.statusAnalyzing"
      : status === "finalizing" ? "runtime.statusSaving"
        : status === "cancelling" ? "runtime.statusCancelling"
          : status === "error" ? "runtime.statusError"
            : status === "cancelled" ? "runtime.statusCancelled"
              : hasAnalysis ? "runtime.statusReady" : "runtime.statusNotAnalyzed"

  return (
    <TooltipProvider delayDuration={250}>
      <section className="min-w-0 space-y-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-foreground">{t("toolbar.title")}</h2>
          <p role="status" className="truncate text-xs text-muted-foreground" title={lastAnalyzedAt ? `${t(statusKey)} · ${lastAnalyzedAt}` : t(statusKey)}>
            {t(statusKey)}{lastAnalyzedAt ? ` · ${lastAnalyzedAt}` : ""}
          </p>
        </div>
        <Badge
          variant="outline"
          className={cn(
            "text-[11px]",
            hasProvider
              ? "border-success/30 bg-success/10 text-success"
              : "border-warning/40 bg-warning/10 text-warning",
          )}
        >
          {hasProvider ? t("overview.providerReady") : t("overview.providerRequired")}
        </Badge>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/70 pt-2">
        <div className="flex min-w-0 flex-col gap-1.5 min-[390px]:flex-row min-[390px]:items-center min-[390px]:justify-between">
          <div className="flex min-w-0 items-center gap-1">
            <span id="analysis-preset-label" className="text-xs font-medium text-foreground">
              {t("toolbar.presetLabel")}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t("toolbar.presetInfoAria")}
                  aria-expanded={showPresetHint}
                  title={t("toolbar.presetHint")}
                  onClick={() => setShowPresetHint((prev) => !prev)}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Info className="h-3.5 w-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start">
                <p className="max-w-[16rem] text-xs leading-relaxed">{t("toolbar.presetHint")}</p>
              </TooltipContent>
            </Tooltip>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-labelledby="analysis-preset-label"
            className="grid w-full shrink-0 grid-cols-3 gap-0.5 min-[390px]:w-auto"
            disabled={isAnalysisPresetLoading || isAnalysisPresetSaving}
            value={analysisPresetId}
            onValueChange={(value) => {
              if (!value) return
              void onAnalysisPresetChange(value as AnalysisPresetId)
            }}
          >
            {ANALYSIS_PRESET_IDS.map((presetId) => (
              <ToggleGroupItem
                key={presetId}
                value={presetId}
                title={t(`analysisPreset.${presetId}Description`)}
                aria-label={t(`analysisPreset.${presetId}Description`)}
                className="h-7 px-2 text-[11px] font-medium whitespace-nowrap"
              >
                {t(`analysisPreset.${presetId}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {showPresetHint ? (
          <p className="rounded bg-secondary/70 px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            {t("toolbar.presetHint")}
          </p>
        ) : null}
      </div>

      <div className="flex min-w-0">
        {action.kind === "configure-provider" ? (
          <Button size="sm" className="w-full gap-1.5" onClick={onConfigureProvider}>
            <Settings2 className="h-3.5 w-3.5" aria-hidden />
            {t("overview.configureProvider")}
          </Button>
        ) : action.kind === "cancel" ? (
          <Button
            size="sm"
            variant="destructive"
            className="w-full gap-1.5"
            onClick={onCancel}
            disabled={isCancelling}
            aria-label={t("toolbar.cancelAnalysis")}
          >
            <Square className="h-3.5 w-3.5" aria-hidden />
            {isCancelling ? t("task.cancelling") : t("common.cancel")}
          </Button>
        ) : action.kind === "finalizing" ? (
          <Button
            size="sm"
            variant="secondary"
            className="w-full gap-1.5"
            disabled
            aria-label={t("toolbar.savingAnalysis")}
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {t("task.savingAnalysis")}
          </Button>
        ) : (
          <Button
            size="sm"
            variant={action.kind === "regenerate" ? "outline" : "default"}
            className="w-full gap-1.5"
            disabled={!canAnalyze}
            onClick={() => onAnalyze({ force: action.kind === "regenerate" })}
          >
            {status === "loading-transcript" || status === "analyzing" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : action.kind === "regenerate" ? (
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <PlayCircle className="h-3.5 w-3.5" aria-hidden />
            )}
            {action.kind === "regenerate" ? t("overview.regenerate") : t("overview.generate")}
          </Button>
        )}
      </div>
      </section>
    </TooltipProvider>
  )
}
