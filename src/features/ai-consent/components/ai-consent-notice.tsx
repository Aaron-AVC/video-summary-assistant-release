import type { ReactNode } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  getAiNoticeCopy,
  type AiNoticeLocale,
} from "@/features/ai-consent/lib/notice-copy"

type AiNoticeContentProps = {
  locale: AiNoticeLocale
  footer?: ReactNode
}

export function AiNoticeContent({ locale, footer }: AiNoticeContentProps) {
  const copy = getAiNoticeCopy(locale)

  return (
    <div className="space-y-4 text-sm leading-6 text-foreground">
      <p className="text-muted-foreground">{copy.intro}</p>
      <div className="space-y-4">
        {copy.sections.map((section) => (
          <section key={section.title} className="space-y-1.5">
            <h3 className="font-semibold text-foreground">{section.title}</h3>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} className="text-muted-foreground">{paragraph}</p>
            ))}
            {section.bullets ? (
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                {section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
      <p className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
        {copy.reminder}
      </p>
      {footer}
    </div>
  )
}

type AiConsentNoticeProps = {
  locale: AiNoticeLocale
  open: boolean
  accepting?: boolean
  error?: string | null
  onOpenChange: (open: boolean) => void
  onAccept: () => void
}

export function AiConsentNotice({
  locale,
  open,
  accepting = false,
  error,
  onOpenChange,
  onAccept,
}: AiConsentNoticeProps) {
  const copy = getAiNoticeCopy(locale)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby="ai-consent-notice-description"
        className="max-h-[min(90vh,52rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription id="ai-consent-notice-description">
            {copy.intro}
          </DialogDescription>
        </DialogHeader>
        <AiNoticeContent
          locale={locale}
          footer={error ? (
            <Alert variant="destructive" role="alert">
              <AlertTitle>{copy.error}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={accepting}>
              {copy.close}
            </Button>
          </DialogClose>
          <Button
            type="button"
            disabled={accepting}
            onClick={onAccept}
          >
            {accepting ? copy.accepting : copy.accept}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
