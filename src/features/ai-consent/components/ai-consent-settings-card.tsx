import { useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { SettingsSection, StatusBadge } from "@/features/common/components/settings-ui"
import { AI_NOTICE_VERSION } from "@/features/ai-consent/lib/ai-consent"
import { useAiConsent } from "@/features/ai-consent/components/ai-consent-provider"
import { useI18n } from "@/lib/i18n/i18n-provider"

function formatAcceptedAt(value: string, locale: "en" | "zh-CN") {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale === "zh-CN" ? "zh-CN" : "en-US")
}

export function AiConsentSettingsCard() {
  const { locale } = useI18n()
  const { consent, showNotice, revokeConsent, consentBusy } = useAiConsent()
  const [error, setError] = useState<string | null>(null)
  const zh = locale === "zh-CN"

  async function handleRevoke() {
    setError(null)
    if (!await revokeConsent()) {
      setError(zh ? "撤回 AI 同意失败。" : "AI consent could not be revoked.")
    }
  }

  return (
    <Card className="min-w-0 overflow-hidden border-border bg-card shadow-none" data-testid="ai-consent-settings">
      <CardHeader className="gap-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base">
              {zh ? "AI 数据同意" : "AI data consent"}
            </CardTitle>
            <CardDescription className="text-xs leading-5">
              {zh
                ? "查看当前说明版本、启用状态和同意时间。撤回会取消活动 AI 任务、阻止后续请求；已发送给第三方的数据无法收回，后续处理和删除按服务商政策执行。"
                : "Review the current notice, enabled state, and acceptance time. Revoking cancels active AI tasks and blocks later requests; data already sent to a third party cannot be recalled, and later processing or deletion follows the Provider's policies."}
            </CardDescription>
          </div>
          <StatusBadge tone={consent ? "success" : "info"} className="shrink-0 rounded-md px-2 py-1 text-xs">
            {consent ? (zh ? "已启用" : "Accepted") : (zh ? "未启用" : "Locked")}
          </StatusBadge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-0">
        <SettingsSection className="space-y-2 bg-muted/30 p-3 text-xs">
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <span className="text-muted-foreground">{zh ? "说明版本" : "Notice version"}</span>
            <span className="font-mono text-foreground">{AI_NOTICE_VERSION}</span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <span className="text-muted-foreground">{zh ? "同意时间" : "Accepted at"}</span>
            <span className="text-right text-foreground">
              {consent
                ? formatAcceptedAt(consent.acceptedAt, locale)
                : (zh ? "尚未同意" : "Not accepted")}
            </span>
          </div>
        </SettingsSection>
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertTitle>{zh ? "操作失败" : "Action failed"}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={showNotice}>
            {zh ? "查看说明" : "View notice"}
          </Button>
          {consent ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={consentBusy}
              onClick={() => void handleRevoke()}
            >
              {zh ? "撤回同意" : "Revoke consent"}
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
