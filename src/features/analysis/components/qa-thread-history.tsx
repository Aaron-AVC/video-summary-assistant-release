import { History, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { QaThreadEntity } from "@/lib/schemas/persistence"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { cn } from "@/lib/utils"

type QaThreadHistoryProps = {
  disabled?: boolean
  currentThreadId?: string | null
  threads: QaThreadEntity[]
  onOpen: (threadId: string) => void | Promise<void>
  onDelete: (threadId: string) => void | Promise<void>
}

export function QaThreadHistory({ disabled = false, currentThreadId, threads, onOpen, onDelete }: QaThreadHistoryProps) {
  const { t, locale } = useI18n()
  return (
    <div
      className="w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-lg"
      data-layout-check="qa-thread-history"
    >
      <div className="mb-2 flex items-center gap-1.5 border-b border-border pb-1.5 text-xs font-semibold text-foreground">
        <History className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        <span>{t("ask.conversationHistory")}</span>
      </div>
      {threads.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">{t("ask.noConversations")}</p>
      ) : (
        <div className="flex max-h-[min(60vh,24rem)] min-w-0 flex-col gap-1 overflow-y-auto overflow-x-hidden">
          {threads.map((thread) => {
            const active = thread.id === currentThreadId
            return (
              <div
                key={thread.id}
                className={cn(
                  "flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-md border p-1 transition-colors",
                  active ? "border-foreground/30 bg-accent" : "border-transparent hover:bg-accent/60",
                )}
              >
                <Button
                  disabled={disabled}
                  variant="ghost"
                  size="sm"
                  className="h-auto min-w-0 flex-1 justify-start overflow-hidden px-2 py-1.5 text-left"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onOpen(thread.id)}
                >
                  <span className="flex min-w-0 flex-col items-start overflow-hidden">
                    <span className="block max-w-full truncate text-xs font-medium text-foreground">{thread.title}</span>
                    <span className="block max-w-full truncate text-[11px] text-muted-foreground">
                      {new Date(thread.updatedAt).toLocaleString(locale)}
                    </span>
                  </span>
                </Button>
                <Button
                  disabled={disabled}
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={t("ask.deleteThread", { title: thread.title })}
                  onClick={() => onDelete(thread.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
