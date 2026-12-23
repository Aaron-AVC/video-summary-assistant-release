import { Loader2, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { ActiveAskTask } from "@/features/analysis/lib/ask-task-controller"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { getAskTaskPresentation } from "@/sidepanel/lib/task-presentation"

type ActiveAskTaskBannerProps = {
  task: ActiveAskTask
  onCancel: () => void
}

export function ActiveAskTaskBanner({ task, onCancel }: ActiveAskTaskBannerProps) {
  const { t } = useI18n()
  const presentation = getAskTaskPresentation(task.phase)

  return (
    <div className="flex min-w-0 items-center justify-between gap-2.5 rounded-lg border border-border bg-secondary/70 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Loader2 className={`h-3.5 w-3.5 shrink-0 text-foreground ${presentation.spinnerAnimated ? "animate-spin" : ""}`} />
        <div className="min-w-0 text-xs">
          <div className="font-medium text-foreground [overflow-wrap:anywhere]">{t("task.activeAsk", { title: task.snapshot.videoTitle })}</div>
          <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{t(presentation.phaseLabelKey)} · {task.snapshot.question}</div>
        </div>
      </div>
      <Button
        variant="destructive"
        size="xs"
        className="shrink-0 gap-1"
        disabled={presentation.cancelDisabled}
        onClick={onCancel}
        aria-label={t("common.cancel")}>
        <Square className="h-3 w-3" aria-hidden />
        {t(presentation.cancelling ? "task.cancelling" : "common.cancel")}
      </Button>
    </div>
  )
}
