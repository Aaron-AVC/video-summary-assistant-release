import { type ReactNode, useEffect, useRef, useState } from "react"
import { ArrowDown, CornerDownLeft, Loader2, Play } from "lucide-react"

import type { AskVideoAnswer } from "@/features/analysis/lib/analysis-schema"
import type { QaMessageEntity } from "@/lib/schemas/persistence"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useI18n } from "@/lib/i18n/i18n-provider"

type AskAiPanelProps = {
  question: string
  answer: AskVideoAnswer | null
  messages?: QaMessageEntity[]
  isAsking: boolean
  canAsk: boolean
  disabledReason?: string | null
  errorMessage: string | null
  onQuestionChange: (question: string) => void
  onAsk: () => void | Promise<void>
  onFollowUp: (question: string) => void
  onJump: (timestampSeconds: number) => void | Promise<void>
  formatTimestamp: (timestampSeconds: number) => string
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = []
  const tokenPattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let tokenIndex = 0

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-code-${tokenIndex++}`}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${tokenIndex++}`} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      )
    }
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }
  return parts
}

function MarkdownMessage({ content }: { content: string }) {
  const blocks: ReactNode[] = []
  const fenceRegex = /```([\w-]*)\r?\n?([\s\S]*?)```/g
  let cursor = 0
  let blockKey = 0
  let fenceMatch: RegExpExecArray | null

  const renderProseSegment = (segment: string) => {
    const paragraphs = segment.split(/\r?\n\s*\r?\n/)
    for (const para of paragraphs) {
      const trimmed = para.trim()
      if (!trimmed) continue
      const lines = trimmed.split(/\r?\n/)
      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        blocks.push(
          <ul key={`ul-${blockKey++}`} className="my-1.5 list-disc space-y-1 pl-4">
            {lines.map((line, i) => (
              <li key={i} className="leading-6 [overflow-wrap:anywhere]">
                {renderInlineMarkdown(line.replace(/^[-*]\s+/, ""), `li-${blockKey}-${i}`)}
              </li>
            ))}
          </ul>,
        )
        continue
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l))) {
        blocks.push(
          <ol key={`ol-${blockKey++}`} className="my-1.5 list-decimal space-y-1 pl-4">
            {lines.map((line, i) => (
              <li key={i} className="leading-6 [overflow-wrap:anywhere]">
                {renderInlineMarkdown(line.replace(/^\d+\.\s+/, ""), `oli-${blockKey}-${i}`)}
              </li>
            ))}
          </ol>,
        )
        continue
      }
      const firstLine = lines[0]
      if (lines.length === 1 && /^#{1,3}\s+/.test(firstLine)) {
        blocks.push(
          <h4 key={`h-${blockKey++}`} className="mt-2 mb-1 text-[13.5px] font-semibold text-foreground [overflow-wrap:anywhere]">
            {renderInlineMarkdown(firstLine.replace(/^#{1,3}\s+/, ""), `h-${blockKey}`)}
          </h4>,
        )
        continue
      }
      blocks.push(
        <p key={`p-${blockKey++}`} className="my-1.5 whitespace-pre-wrap leading-6 first:mt-0 last:mb-0 [overflow-wrap:anywhere]">
          {renderInlineMarkdown(trimmed, `p-${blockKey}`)}
        </p>,
      )
    }
  }

  while ((fenceMatch = fenceRegex.exec(content)) !== null) {
    if (fenceMatch.index > cursor) {
      renderProseSegment(content.slice(cursor, fenceMatch.index))
    }
    const lang = fenceMatch[1]?.trim()
    const code = fenceMatch[2].replace(/\r?\n$/, "")
    blocks.push(
      <div key={`pre-${blockKey++}`} className="my-2 min-w-0 max-w-full overflow-hidden rounded-md border border-border bg-muted">
        {lang ? (
          <div className="border-b border-border/80 px-2.5 py-1 font-mono text-[11px] uppercase text-muted-foreground">
            {lang}
          </div>
        ) : null}
        <pre className="max-w-full overflow-x-auto p-2.5 font-mono text-xs leading-5 text-foreground">
          <code>{code}</code>
        </pre>
      </div>,
    )
    cursor = fenceMatch.index + fenceMatch[0].length
  }

  if (cursor < content.length) {
    renderProseSegment(content.slice(cursor))
  }

  return <div className="min-w-0 max-w-full text-[13.5px] text-foreground/95">{blocks}</div>
}

export function AskAiPanel({
  question,
  answer,
  messages = [],
  isAsking,
  canAsk,
  disabledReason = null,
  errorMessage,
  onQuestionChange,
  onAsk,
  onFollowUp,
  onJump,
  formatTimestamp,
}: AskAiPanelProps) {
  const { t } = useI18n()
  const visibleMessages: QaMessageEntity[] = messages.length > 0
    ? messages
    : answer
      ? [{
        id: "current-answer",
        threadId: "current",
        sequence: 0,
        role: "assistant" as const,
        content: answer.answer,
        citations: answer.citations,
        suggestedJumps: answer.suggestedJumps,
        followUps: answer.followUps,
        createdAt: new Date().toISOString(),
      }]
      : []
  const endRef = useRef<HTMLDivElement | null>(null)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)

  useEffect(() => {
    if (visibleMessages.length <= 2 || typeof IntersectionObserver === "undefined") {
      setShowJumpToLatest(false)
      return
    }
    const node = endRef.current
    if (!node) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        setShowJumpToLatest(!entry.isIntersecting)
      },
      { threshold: 0.1 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [visibleMessages.length])

  return (
    <div className="flex min-w-0 flex-col gap-3" data-layout-check="ask-ai-panel">
      {errorMessage ? (
        <p role="alert" className="max-w-full rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive [overflow-wrap:anywhere]">
          {errorMessage}
        </p>
      ) : null}

      {visibleMessages.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-3">
          {visibleMessages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="flex min-w-0 justify-end">
                <div className="max-w-[88%] rounded-lg border border-border bg-secondary px-3 py-2 text-[13px] leading-relaxed text-foreground">
                  <span className="sr-only">{t("ask.you")}: </span>
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</p>
                </div>
              </div>
            ) : (
              <div key={message.id} className="flex min-w-0 flex-col gap-2.5 border-b border-border/60 pb-3 last:border-b-0">
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("ask.assistant")}
                </div>
                <MarkdownMessage content={message.content} />
                {message.contextLimited ? (
                  <p className="text-xs text-muted-foreground">{t("ask.contextLimited")}</p>
                ) : null}

                {message.citations?.length ? (
                  <div className="flex min-w-0 flex-col divide-y divide-border/60 rounded-md border border-border bg-card">
                    {message.citations.map((citation, index) => (
                      <div
                        key={`${message.id}-${citation.startSec}-${citation.endSec}-${index}`}
                        className="flex min-w-0 items-start justify-between gap-2 px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="inline-block font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                            {formatTimestamp(citation.startSec)} – {formatTimestamp(citation.endSec)}
                          </span>
                          {citation.text ? (
                            <p className="max-w-full text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                              {citation.text}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="shrink-0 gap-1"
                          onClick={() => onJump(citation.startSec)}
                        >
                          <Play className="h-3 w-3" aria-hidden />
                          {t("overview.jump")}
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {message.suggestedJumps?.length ? (
                  <div className="flex min-w-0 flex-wrap gap-1.5">
                    {message.suggestedJumps.map((jump, index) => (
                      <Button
                        key={`${message.id}-${jump.title}-${index}`}
                        type="button"
                        variant="secondary"
                        size="xs"
                        className="h-auto max-w-full whitespace-normal py-1 text-left leading-snug"
                        onClick={() => onJump(jump.startSec)}
                      >
                        <Play className="h-3 w-3 shrink-0" aria-hidden />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{jump.title}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}

                {message.followUps?.length ? (
                  <div className="flex min-w-0 flex-wrap gap-1.5">
                    {message.followUps.map((followUp) => (
                      <Button
                        key={followUp}
                        type="button"
                        variant="outline"
                        size="xs"
                        className="h-auto max-w-full whitespace-normal px-2.5 py-1 text-left text-xs leading-snug"
                        onClick={() => onFollowUp(followUp)}
                      >
                        <span className="min-w-0 [overflow-wrap:anywhere]">{followUp}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ),
          )}
          <div ref={endRef} aria-hidden className="h-px w-full" />
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">{t("ask.groundedFollowUp")}</p>
          <p className="mt-1 [overflow-wrap:anywhere]">{disabledReason ?? t("ask.disabledReason")}</p>
        </div>
      )}

      <div
        data-ask-composer="sticky"
        className="sticky bottom-0 z-20 -mx-1 bg-background/95 px-1 pb-1 pt-2 backdrop-blur supports-[backdrop-filter]:bg-background/85"
      >
        {showJumpToLatest ? (
          <div className="mb-1.5 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              data-testid="ask-jump-to-latest"
              className="h-6 gap-1 rounded-full border border-border px-2.5 text-[11px] shadow-sm"
              onClick={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
            >
              <ArrowDown className="h-3 w-3" aria-hidden />
              {t("ask.jumpToLatest")}
            </Button>
          </div>
        ) : null}
        <form
          className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border bg-card p-1.5 shadow-sm focus-within:ring-1 focus-within:ring-ring"
          onSubmit={(event) => {
            event.preventDefault()
            void onAsk()
          }}
        >
          <Input
            className="h-8 min-w-0 border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
            value={question}
            onChange={(event) => onQuestionChange(event.target.value)}
            placeholder={t("ask.placeholder")}
            aria-label={t("ask.ariaQuestion")}
            disabled={isAsking}
          />
          <Button
            type="submit"
            size="icon-sm"
            className="shrink-0"
            disabled={!canAsk || isAsking}
            aria-label={t("ask.askAI")}
          >
            {isAsking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <CornerDownLeft className="h-3.5 w-3.5" aria-hidden />
            )}
          </Button>
        </form>
      </div>
    </div>
  )
}
