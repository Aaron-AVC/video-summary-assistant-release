import { AlertTriangle } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { useI18n } from "@/lib/i18n/i18n-provider"

type SummaryCardProps = {
  summary: string | null
  isLoading: boolean
  errorMessage: string | null
}

export function SummaryCard({ summary, isLoading, errorMessage }: SummaryCardProps) {
  const { t } = useI18n()
  return (
    <section className="min-w-0 space-y-2 border-t border-border pt-3.5">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("overview.summary")}
        </h3>
      </div>
      {errorMessage ? (
        <Alert variant="destructive" className="py-2.5">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs font-semibold">{t("overview.analysisFailed")}</AlertTitle>
          <AlertDescription className="text-xs [overflow-wrap:anywhere]">{errorMessage}</AlertDescription>
        </Alert>
      ) : null}
      {isLoading ? (
        <div className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-[92%]" />
          <Skeleton className="h-4 w-[76%]" />
        </div>
      ) : (
        <p className="max-w-full whitespace-pre-wrap text-[13.5px] leading-6 text-foreground/95 [overflow-wrap:anywhere]">
          {summary ?? t("overview.runSummary")}
        </p>
      )}
    </section>
  )
}
