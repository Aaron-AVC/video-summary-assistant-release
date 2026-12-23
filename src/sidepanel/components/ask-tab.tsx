import { useEffect, useRef, useState } from "react"
import { FileText, History, MessageCircleQuestion, Plus, Settings2, Sparkles } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { AskAiPanel } from "@/features/analysis/components/ask-ai-panel"
import type { AskVideoAnswer } from "@/features/analysis/lib/analysis-schema"
import { EmptyState } from "@/features/common/components/empty-state"
import { getAskRequirement, hasAskModelSelection } from "@/sidepanel/lib/sidepanel-ux"
import type { ProviderConfigRecord } from "@/features/settings/lib/settings-storage"
import type { QaMessageEntity, QaThreadEntity } from "@/lib/schemas/persistence"
import { QaThreadHistory } from "@/features/analysis/components/qa-thread-history"
import { useI18n } from "@/lib/i18n/i18n-provider"

export type AskProviderConsentPrompt = {
  kind: "thread" | "credential"
  providerName: string
  sourceBaseUrl: string | null
  targetBaseUrl: string
}

type AskTabProps = {
  hasProvider: boolean
  hasAnalysis: boolean
  hasTranscript: boolean
  transcriptMismatch?: boolean
  question: string
  answer: AskVideoAnswer | null
  messages?: QaMessageEntity[]
  threads?: QaThreadEntity[]
  currentThreadId?: string | null
  isAsking: boolean
  canAsk: boolean
  errorMessage: string | null
  providers?: ProviderConfigRecord[]
  selectedProviderId?: string
  selectedModel?: string
  onProviderChange?: (providerId: string) => void
  onModelChange?: (model: string) => void
  providerConsentPrompt?: AskProviderConsentPrompt | null
  isTranscriptLoading: boolean
  onQuestionChange: (question: string) => void
  onAsk: () => void | Promise<void>
  onContinueWithProvider?: () => void | Promise<void>
  onStartNewConversation?: () => void | Promise<void>
  onCancelProviderConsent?: () => void
  onFollowUp: (question: string) => void
  onNewChat?: () => void
  onOpenThread?: (threadId: string) => void | Promise<void>
  onDeleteThread?: (threadId: string) => void | Promise<void>
  onJump: (timestampSeconds: number) => void | Promise<void>
  onOpenSettings: () => void
  onOpenOverview: () => void
  onLoadTranscript: () => void | Promise<void>
  onCancelLoad: () => void
  formatTimestamp: (timestampSeconds: number) => string
}

export function AskTab({
  hasProvider,
  hasAnalysis,
  hasTranscript,
  transcriptMismatch = false,
  question,
  answer,
  messages = [],
  threads = [],
  currentThreadId,
  isAsking,
  canAsk,
  errorMessage,
  providers = [],
  selectedProviderId = "",
  selectedModel = "",
  onProviderChange = () => undefined,
  onModelChange = () => undefined,
  providerConsentPrompt = null,
  isTranscriptLoading,
  onQuestionChange,
  onAsk,
  onContinueWithProvider = () => undefined,
  onStartNewConversation = () => undefined,
  onCancelProviderConsent = () => undefined,
  onFollowUp,
  onNewChat = () => undefined,
  onOpenThread = () => undefined,
  onDeleteThread = () => undefined,
  onJump,
  onOpenSettings,
  onOpenOverview,
  onLoadTranscript,
  onCancelLoad,
  formatTimestamp,
}: AskTabProps) {
  const { t } = useI18n()
  const requirement = getAskRequirement({ hasProvider, hasAnalysis, hasTranscript })
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!historyOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!historyRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHistoryOpen(false)
      }
    }
    window.addEventListener("pointerdown", handlePointerDown)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [historyOpen])

  if (requirement === "provider") {
    return (
      <div className="min-w-0" data-layout-check="ask-tab">
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<Settings2 />}
          title={t("ask.configureProvider")}
          description={t("ask.configureDescription")}
          action={<Button size="sm" onClick={onOpenSettings}>{t("overview.configureProvider")}</Button>}
        />
      </div>
    )
  }

  if (requirement === "analysis") {
    return (
      <div className="min-w-0" data-layout-check="ask-tab">
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<Sparkles />}
          title={t("ask.generateFirst")}
          description={t("ask.generateDescription")}
          action={<Button size="sm" onClick={onOpenOverview}>{t("ask.generateFirst")}</Button>}
        />
      </div>
    )
  }

  if (transcriptMismatch && hasProvider && hasAnalysis) {
    return (
      <div className="min-w-0" data-layout-check="ask-tab">
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<FileText />}
          title={t("ask.transcriptChanged")}
          description={t("ask.transcriptChangedDescription")}
          action={<Button size="sm" onClick={onOpenOverview}>{t("ask.goOverview")}</Button>}
        />
      </div>
    )
  }

  if (requirement === "transcript") {
    return (
      <div className="min-w-0" data-layout-check="ask-tab">
        <EmptyState
          className="rounded-lg border border-dashed border-border bg-card p-6"
          icon={<FileText />}
          title={t("ask.loadTranscript")}
          description={t("ask.loadDescription")}
          action={(
            <Button size="sm" onClick={isTranscriptLoading ? onCancelLoad : onLoadTranscript}>
              {isTranscriptLoading ? t("common.cancel") : t("ask.loadTranscript")}
            </Button>
          )}
        />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-layout-check="ask-tab">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
          <MessageCircleQuestion className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{t("ask.video")}</span>
        </div>
        <div ref={historyRef} className="relative flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={isAsking}
            onClick={onNewChat}
            className="gap-1"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t("ask.newChat")}
          </Button>
          <Button
            type="button"
            variant={historyOpen ? "secondary" : "outline"}
            size="xs"
            aria-expanded={historyOpen}
            aria-haspopup="dialog"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="gap-1"
          >
            <History className="h-3.5 w-3.5" aria-hidden />
            {t("ask.history")}
          </Button>
          {historyOpen || threads.length > 0 ? (
            <div
              className={
                historyOpen
                  ? "absolute right-0 top-full z-30 mt-1.5 w-[min(24rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-x-hidden"
                  : "hidden max-w-[calc(100vw-1.5rem)] overflow-x-hidden"
              }
            >
              <QaThreadHistory
                disabled={isAsking}
                currentThreadId={currentThreadId}
                threads={threads}
                onOpen={(threadId) => {
                  setHistoryOpen(false)
                  return onOpenThread(threadId)
                }}
                onDelete={onDeleteThread}
              />
            </div>
          ) : null}
        </div>
      </div>

      {providers.length > 0 ? (
        <div className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-border bg-card p-2.5 min-[350px]:grid-cols-2">
          <label className="grid min-w-0 gap-1 text-[11px] font-medium text-muted-foreground">
            {t("ask.provider")}
            <Select disabled={isAsking} onValueChange={onProviderChange} value={selectedProviderId}>
              <SelectTrigger className="h-8 min-w-0 text-xs text-foreground">
                <SelectValue placeholder={t("provider.select")}>
                  {providers.find((provider) => provider.id === selectedProviderId)?.name}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {providers.map((provider) => (
                    <SelectItem key={provider.id} value={provider.id} className="text-xs">
                      {provider.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </label>
          <label className="grid min-w-0 gap-1 text-[11px] font-medium text-muted-foreground">
            {t("ask.model")}
            <Input
              className="h-8 min-w-0 font-mono text-xs text-foreground"
              disabled={isAsking}
              onChange={(event) => onModelChange(event.target.value)}
              value={selectedModel}
            />
          </label>
        </div>
      ) : null}

      {providerConsentPrompt ? (
        <Alert className="border-destructive/50 bg-destructive/5" role="alertdialog">
          <AlertTitle className="text-xs font-semibold text-foreground">{t("ask.providerConsentTitle")}</AlertTitle>
          <AlertDescription className="space-y-2.5 text-xs">
            <p className="leading-relaxed">
              {providerConsentPrompt.kind === "thread"
                ? t("ask.threadProviderConsentWarning", { provider: providerConsentPrompt.providerName })
                : t("ask.credentialProviderConsentWarning", { provider: providerConsentPrompt.providerName })}
            </p>
            {providerConsentPrompt.kind === "thread" ? (
              <p className="leading-relaxed text-muted-foreground">{t("ask.newConversationContextNote")}</p>
            ) : null}
            {providerConsentPrompt.kind === "credential" ? (
              <p className="leading-relaxed text-muted-foreground">{t("ask.credentialProviderContextNote")}</p>
            ) : null}
            {providerConsentPrompt.sourceBaseUrl ? (
              <p className="break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-foreground">
                {t("ask.providerConsentRoute", {
                  source: providerConsentPrompt.sourceBaseUrl,
                  target: providerConsentPrompt.targetBaseUrl,
                })}
              </p>
            ) : (
              <p className="break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-foreground">
                {t("ask.providerConsentUnknownSource", { target: providerConsentPrompt.targetBaseUrl })}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              <Button size="xs" onClick={onContinueWithProvider} type="button">
                {t("ask.continueWithCurrentProvider")}
              </Button>
              {providerConsentPrompt.kind === "thread" ? (
                <Button size="xs" onClick={onStartNewConversation} type="button" variant="outline">
                  {t("ask.startNewConversation")}
                </Button>
              ) : null}
              <Button size="xs" onClick={onCancelProviderConsent} type="button" variant="ghost">
                {t("ask.cancelProviderConsent")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      <AskAiPanel
        question={question}
        answer={answer}
        messages={messages}
        isAsking={isAsking}
        canAsk={canAsk && hasAskModelSelection(selectedModel)}
        disabledReason={question.trim() ? null : t("ask.typeQuestion")}
        errorMessage={errorMessage}
        onQuestionChange={onQuestionChange}
        onAsk={onAsk}
        onFollowUp={onFollowUp}
        onJump={onJump}
        formatTimestamp={formatTimestamp}
      />
      <p className="sr-only">
        <MessageCircleQuestion /> {t("ask.loadDescription")}
      </p>
    </div>
  )
}
