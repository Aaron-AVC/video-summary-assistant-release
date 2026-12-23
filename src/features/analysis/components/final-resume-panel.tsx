import { AlertTriangle, Loader2, RotateCcw, Sparkles } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { FinalResumeChoice } from "@/features/analysis/lib/final-resume-coordinator"
import type { FinalResumeView } from "@/sidepanel/analysis/final-resume-availability"
import { translate } from "@/lib/i18n/i18n"
import type { TranslationKey } from "@/lib/i18n/en"
import { useI18n } from "@/lib/i18n/i18n-provider"

/** Optional locale injection so component tests can pin a language explicitly. */
export type FinalResumeTranslate = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string

/** Renders panel copy for a pinned locale; used by component tests. */
export function createFinalResumeTranslate(locale: "en" | "zh-CN"): FinalResumeTranslate {
  return (key, params) => translate(locale, key, params)
}

type FinalResumePanelProps = {
  view: FinalResumeView
  /** The status carried by the original Final failure, shown as a sanitized HTTP code. */
  errorMessage: string | null
  videoTitle: string | null
  onResume: (choice?: FinalResumeChoice) => void
  onRegenerate: () => void
  onCancel: () => void
  analysisTaskActive?: boolean
  /** Test-only override; production always reads the active i18n locale. */
  translate?: FinalResumeTranslate
}

/**
 * The manual Final-only resume entry.
 *
 * It is deliberately separate from Generate/Regenerate: resuming reuses the
 * retained chunk summaries and costs one final request, while regenerating
 * discards the checkpoint and repeats the whole run. When the checkpoint is no
 * longer usable the panel only offers a fresh regeneration.
 */
export function FinalResumePanel({
  view,
  errorMessage,
  videoTitle,
  onResume,
  onRegenerate,
  onCancel,
  analysisTaskActive = false,
  translate,
}: FinalResumePanelProps) {
  const i18n = useI18n()
  const t: FinalResumeTranslate = translate ?? i18n.t
  const isChecking = view.phaseLabel === "checking"
  const isResuming = view.phaseLabel === "resuming" || isChecking
  const progressLabel = isChecking ? t("finalResume.checking") : t("finalResume.resuming")
  const isSaving = view.phaseLabel === "saving"
  const busy = isResuming || isSaving

  if (view.visible) {
    return (
      <section
        className="min-w-0 rounded-lg border border-warning/40 bg-warning/5 p-3"
        data-testid="final-resume-panel"
        data-resume-phase={view.phaseLabel}>
        <div className="flex flex-col gap-2.5">
          <div className="flex min-w-0 items-start gap-2">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <div className="min-w-0 flex-1 text-xs">
              <div className="font-semibold text-foreground [overflow-wrap:anywhere]">
                {t("finalResume.title")}
                {view.status?.status ? ` · HTTP ${view.status.status}` : ""}
              </div>
              <div className="mt-0.5 leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                {isSaving
                  ? t("finalResume.saving")
                  : isResuming
                    ? progressLabel
                    : t(view.regeneration ? "finalResume.newCost" : "finalResume.description")}
              </div>
              {!busy ? (
                <>
                  <div className="mt-1 leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {t(view.regeneration ? "finalResume.existingCost" : "finalResume.cost")}
                  </div>
                  <div className="mt-0.5 leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {t("finalResume.remaining", { minutes: view.remainingMinutes })}
                  </div>
                </>
              ) : null}
              {errorMessage ? (
                <div className="mt-1.5 rounded bg-secondary px-2 py-1 text-foreground/90 [overflow-wrap:anywhere]">{errorMessage}</div>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:flex-wrap">
            {isSaving ? (
              <Button variant="secondary" size="sm" className="min-w-0 flex-1 gap-1.5" disabled>
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                {t("finalResume.saving")}
              </Button>
            ) : isResuming ? (
              <>
                <Button variant="secondary" size="sm" className="min-w-0 flex-1 gap-1.5" disabled>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                  {progressLabel}
                </Button>
                <Button variant="destructive" size="sm" className="gap-1.5" onClick={onCancel}>
                  {t("common.cancel")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  className="h-auto min-h-8 min-w-0 flex-1 whitespace-normal py-1.5 gap-1.5"
                  disabled={!view.canStart}
                  onClick={() => onResume(view.regeneration ? "continue-new" : undefined)}
                  data-testid="final-resume-continue">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{t(view.regeneration ? "finalResume.continueNew" : "finalResume.cta")}</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-auto min-h-8 whitespace-normal py-1.5 gap-1.5"
                  disabled={!view.canStart}
                  onClick={view.regeneration ? () => onResume("use-existing") : onRegenerate}
                  data-testid={view.regeneration ? "final-resume-use-existing" : "final-resume-regenerate"}>
                  {!view.regeneration && <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                  <span>{t(view.regeneration ? "finalResume.useExisting" : "finalResume.regenerate")}</span>
                </Button>
              </>
            )}
          </div>
        </div>
      </section>
    )
  }

  // `not-available` can be the checkpoint candidate state while the Final task
  // is still running. Do not show an invalidation alert until that task releases.
  if (analysisTaskActive && view.reason === "not-available") return null

  // A checkpoint that can no longer be resumed must still offer a fresh run and
  // explain why the cheaper continuation is gone.
  const reasonKey = view.reason === "expired"
    ? "finalResume.expired"
    : view.reason === "conflict"
      ? "finalResume.conflict"
      : view.reason === "tab-changed"
        || view.reason === "content-key-changed"
        || view.reason === "part-changed"
        || view.reason === "title-changed"
        || view.reason === "duration-changed"
        || view.reason === "transcript-changed"
        || view.reason === "provider-changed"
        || view.reason === "preset-changed"
        ? "finalResume.identityChanged"
        : "finalResume.invalidated"

  if (!errorMessage && view.reason === "no-checkpoint") return null

  return (
    <section
      className="min-w-0 rounded-lg border border-border bg-card p-3"
      data-testid="final-resume-unavailable"
      data-resume-reason={view.reason ?? "unknown"}>
      <div className="flex flex-col gap-2.5">
        <Alert variant="destructive" className="py-2.5">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs font-semibold">
            {t("finalResume.title")}
            {view.status?.status ? ` · HTTP ${view.status.status}` : ""}
          </AlertTitle>
          <AlertDescription className="text-xs [overflow-wrap:anywhere]">
            {errorMessage ?? t(reasonKey)}
          </AlertDescription>
        </Alert>
        <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{t(reasonKey)}</p>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={onRegenerate}
          data-testid="final-resume-regenerate-unavailable">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          {videoTitle ? t("finalResume.regenerate") : t("overview.generate")}
        </Button>
      </div>
    </section>
  )
}
